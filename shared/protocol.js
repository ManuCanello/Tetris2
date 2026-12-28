// Online protocol shared by the browser client and the Node server (no Node imports).
// Every message is a JSON object whose type lives in the `t` field.

export const MAX_PLAYERS = 4;
export const CODE_LENGTH = 4;
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // A-Z without I and O
export const MAX_RAW_BYTES = 64 * 1024;
export const MAX_NAME = 12;
export const MAX_ID = 32;
export const STATE_RATE_PER_SEC = 15;
export const SPELL_RATE_PER_SEC = 2;
export const MAX_HEIGHT = 1000; // blocks; state.height must be within 0..MAX_HEIGHT
export const MAX_LIVES = 3; // state.lives must be within 0..MAX_LIVES (or null when the mode has no lives)
export const WS_PATH = '/ws';
// Spell ids (duplicated from the client spell engine on purpose: no client imports here).
export const LIGHT_SPELLS = ['petrify', 'ivy', 'towerPiece', 'extraLife', 'undo'];
export const DARK_SPELLS = ['large', 'mystery', 'slowDown', 'fastBrick', 'iceBrick', 'autoRotate', 'noRotate',
  'bubble', 'ghosts', 'mist', 'grass'];
export const COMBO_SPELLS = ['super', 'superDuper'];
export const SPELL_IDS = [...LIGHT_SPELLS, ...DARK_SPELLS, ...COMBO_SPELLS];
export const MODES = ['race', 'survival', 'puzzle', 'classic'];
// Classic end condition (S47.3): seconds per game, or null = until the top out.
export const TIME_LIMITS = [120, 180, 300];
// result.score and state.score (Puzzle and Classic, optional integers) must be within
// MIN_SCORE..MAX_SCORE. Classic NES points go far beyond the puzzle piece counts.
export const MIN_SCORE = -10000;
export const MAX_SCORE = 999999;
export const PLAYER_STATUSES = ['playing', 'finished', 'out'];
export const RESULT_STATUSES = ['finished', 'out'];

export const MSG = {
  // client -> server
  HELLO: 'hello', CREATE: 'create', JOIN: 'join', MODE: 'mode', START: 'start',
  STATE: 'state', SPELL: 'spell', RESULT: 'result', LEAVE: 'leave',
  // server -> client
  WELCOME: 'welcome', ROOM: 'room', ERROR: 'error', ENDED: 'ended',
};

export const ERR = { NOT_FOUND: 'notFound', FULL: 'full', STARTED: 'started', BAD_REQUEST: 'badRequest' };

const BAD = Object.freeze({ ok: false, code: ERR.BAD_REQUEST });
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID;
const inRange = (v, min, max) => isNum(v) && v >= min && v <= max;
const isScore = (v) => Number.isInteger(v) && inRange(v, MIN_SCORE, MAX_SCORE);

// Validates and normalizes an already-decoded message. Returns {ok, msg} or {ok:false, code}.
export function validateClientMessage(m) {
  if (!isObj(m) || typeof m.t !== 'string') return BAD;
  switch (m.t) {
    case MSG.HELLO: {
      if (typeof m.name !== 'string') return BAD;
      const name = m.name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!name || name.length > MAX_NAME) return BAD;
      return { ok: true, msg: { t: m.t, name } };
    }
    case MSG.CREATE: case MSG.START: case MSG.LEAVE:
      return { ok: true, msg: { t: m.t } };
    case MSG.JOIN: {
      if (typeof m.code !== 'string') return BAD;
      const code = m.code.trim().toUpperCase();
      return CODE_RE.test(code) ? { ok: true, msg: { t: m.t, code } } : BAD;
    }
    case MSG.MODE: {
      if (!MODES.includes(m.mode)) return BAD;
      // timeLimit is optional (Classic end condition): null or one of TIME_LIMITS.
      if (m.timeLimit === undefined) return { ok: true, msg: { t: m.t, mode: m.mode } };
      if (m.timeLimit !== null && !TIME_LIMITS.includes(m.timeLimit)) return BAD;
      return { ok: true, msg: { t: m.t, mode: m.mode, timeLimit: m.timeLimit } };
    }
    case MSG.STATE: {
      if (!isObj(m.snap) || !inRange(m.height, 0, MAX_HEIGHT)
        || !(m.lives === null || inRange(m.lives, 0, MAX_LIVES))
        || !PLAYER_STATUSES.includes(m.status)) return BAD;
      let size;
      try { size = JSON.stringify(m.snap).length; } catch { return BAD; }
      if (size > MAX_RAW_BYTES) return BAD;
      // score is optional (Puzzle live score, S43); when present it must be an integer in range.
      if (m.score !== undefined && !isScore(m.score)) return BAD;
      const msg = { t: m.t, snap: m.snap, height: m.height, lives: m.lives, status: m.status };
      if (m.score !== undefined) msg.score = m.score;
      return { ok: true, msg };
    }
    case MSG.SPELL:
      if (!isId(m.target) || !SPELL_IDS.includes(m.spell)) return BAD;
      return { ok: true, msg: { t: m.t, target: m.target, spell: m.spell } };
    case MSG.RESULT:
      if (!RESULT_STATUSES.includes(m.status) || !inRange(m.time, 0, Number.MAX_VALUE)) return BAD;
      // score is optional (Puzzle only); when present it must be in range.
      if (m.score !== undefined && !isScore(m.score)) return BAD;
      return {
        ok: true,
        msg: m.score === undefined
          ? { t: m.t, status: m.status, time: m.time }
          : { t: m.t, status: m.status, time: m.time, score: m.score },
      };
    default:
      return BAD;
  }
}

// Parses a raw text frame (string) into a validated client message.
export function parseClientMessage(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_RAW_BYTES) return BAD;
  let m;
  try { m = JSON.parse(raw); } catch { return BAD; }
  return validateClientMessage(m);
}
