// A match groups every player's tower and applies the game-mode rules
// (Race: reach and hold the goal line; Survival: lives are the only limit, speed-up),
// hands out magic offers, drives bots and Auto Build pieces, and exposes the
// online hooks (castRemote, localState, localResult, finishOnline).
import { AABB, Vec2 } from 'planck';
import { Board, BASE_FALL_SPEED, SCENARIOS } from './board.js';
import { Bot } from './bot.js';
import { ClassicBoard } from './classic.js';
import { ClassicBot } from './classicBot.js';
import { castSpell, LIGHT, DARK, isDark } from './spells.js';
import { mulberry32 } from '../../../shared/rng.js';
import { t } from '../i18n.js';

export const GOAL_HOLD = 3; // seconds the tower must stay settled at the goal
export const MAX_LIVES = 3;
export const SPEEDUP_PERIOD = 30; // survival: +10 % fall speed every period
export const SPEEDUP_STEP = 0.1;
export const MAGIC_EVERY = 7; // landed pieces per magic opportunity
// Pieces lost within this many seconds of a costly loss cost nothing more: one
// life (Survival) or one terrain raise (Puzzle) for a collapse (S34).
export const LOSS_GRACE = 1.5;
export const SUPER_DUPER_CHANCE = 0.04;
export const SUPER_CHANCE = 0.1;
export const STATE_INTERVAL = 0.1; // online: localState at most 10/s
// Puzzle: seconds the shatter animation of pieces removed at the limit lasts (S40).
export const BREAK_DURATION = 0.8;
const BOT_MAGIC_DELAY = [1, 3]; // seconds before a bot takes its offer

// Puzzle base scenario for a match seed (S32): deterministic, so every client
// of an online room (same seed) plays on the same base.
export function pickScenario(seed) {
  const r = mulberry32((seed ^ 0x2545f491) >>> 0)();
  return SCENARIOS[Math.min(SCENARIOS.length - 1, Math.floor(r * SCENARIOS.length))];
}

export function fmtTime(s) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${ss}`;
}

export class Match {
  constructor({
    mode = 'race',
    seed = 1,
    players = [{ id: 'me', name: 'You', type: 'local' }],
    goalHeight = 20,
    limitHeight = 10,
    online = false,
    timeLimit = null, // Classic: seconds per game, or null = until the top out (S47.3)
  } = {}) {
    this.online = !!online;
    this.rand = mulberry32((seed ^ 0x9e3779b9) >>> 0); // offers and spell randomness
    this.lastStateAt = null;
    this.mode = mode;
    this.seed = seed;
    this.goalHeight = goalHeight;
    this.classic = mode === 'classic';
    this.timeLimit = this.classic && Number.isFinite(timeLimit) && timeLimit > 0 ? timeLimit : null;
    // Puzzle: fixed world y of the limit line (above the initial platform top, 0).
    this.limitY = limitHeight;
    this.elapsed = 0;
    this.over = false;
    this.listeners = {};
    // Race and Survival always play on the classic base (L45).
    this.scenario = mode === 'puzzle' ? pickScenario(seed) : 'classic';
    this.scenarioAnnounced = mode !== 'puzzle';
    const survival = mode === 'survival';
    const makeBoard = () => (this.classic ? new ClassicBoard({ seed }) : new Board({ seed, scenario: this.scenario }));
    this.players = players.map((p, i) => {
      const player = {
        ...p,
        board: p.type === 'remote' ? null : makeBoard(),
        snapshot: null,
        height: 0,
        status: 'playing',
        lives: survival ? MAX_LIVES : null,
        maxLives: survival ? MAX_LIVES : null,
        finishTime: null,
        outTime: null,
        goalTimer: 0,
        landedCount: 0,
        score: 0, // Puzzle: pieces on the tower; Classic: NES points
        finalScore: null,
        breaks: [], // Puzzle: pieces shattering at the limit (S40)
        offer: null,
        magicDelay: null,
        resultSent: false,
        bot: null,
      };
      if (player.board && this.classic) {
        player.board.on('topout', () => this._onTopOut(player));
      } else if (player.board) {
        player.baseFallSpeed = player.board.fallSpeed;
        player.board.on('lost', () => this._onLost(player));
        player.board.on('landed', () => this._onLanded(player));
      }
      if (player.type === 'bot' && player.board && this.classic) {
        player.bot = new ClassicBot(player.board, {
          level: p.level || 'normal',
          rand: mulberry32((seed + 7919 * (i + 1)) >>> 0),
        });
      } else if (player.type === 'bot' && player.board) {
        player.bot = new Bot(player.board, {
          level: p.level || 'normal',
          rand: mulberry32((seed + 7919 * (i + 1)) >>> 0),
        });
      }
      return player;
    });
    this.local = this.players.find((p) => p.type === 'local');
    // Puzzle: Ivy is ready from the start and can be cast once (S30).
    if (this.mode === 'puzzle') {
      for (const p of this.players) if (p.board) p.offer = ['ivy'];
    }
  }

  on(event, fn) {
    (this.listeners[event] ||= []).push(fn);
  }

  emit(event, ...args) {
    for (const fn of this.listeners[event] || []) fn(...args);
  }

  toast(text, kind, playerId) {
    this.emit('toast', text, kind, playerId);
  }

  heightOf(p) {
    if (p.board) return p.board.getTowerHeight();
    return p.height ?? p.snapshot?.height ?? 0;
  }

  // Classic timed games: seconds left (never negative), null when untimed.
  timeLeft() {
    return this.timeLimit == null ? null : Math.max(0, this.timeLimit - this.elapsed);
  }

  // Modes whose players carry a score (state, result, ranking).
  get scored() {
    return this.mode === 'puzzle' || this.classic;
  }

  update(dt) {
    // Break animations keep ageing after the end (a solo turn ends the match).
    this._ageBreaks(dt);
    if (this.over) return;
    if (!this.scenarioAnnounced) {
      // Listeners attach after construction, so announce on the first update.
      this.scenarioAnnounced = true;
      this.toast(t(`scenario_${this.scenario}`), 'good', this.local?.id);
    }
    this.elapsed += dt;
    const speedMult = 1 + SPEEDUP_STEP * Math.floor(this.elapsed / SPEEDUP_PERIOD);
    for (const p of this.players) {
      if (!p.board) continue; // remote: state arrives through setRemoteState
      if (this.mode === 'survival' && p.status === 'playing') {
        p.board.fallSpeed = (p.baseFallSpeed ?? BASE_FALL_SPEED) * speedMult;
      }
      if (p.status === 'playing') {
        if (p.bot) p.bot.update(dt);
        if (p.bot && p.offer) this._botMagic(p, dt);
      }
      p.board.step(dt);
      p.height = p.board.getTowerHeight();
      p.snapshot = p.board.snapshot();
      if (p.status !== 'playing') continue;
      // Survival has no height limit: only lost blocks (lives) matter.
      if (this.mode === 'race') this._raceRules(p, dt);
      else if (this.mode === 'puzzle') this._puzzleRules(p);
      else if (this.classic) p.score = p.board.score;
    }
    if (this.classic) this._classicClock();
    if (this.online) this._onlineSync();
    else this._checkEnd();
  }

  // ---- magic --------------------------------------------------------------

  _onLanded(p) {
    if (this.over || p.status !== 'playing') return;
    p.landedCount++;
    if (this.mode === 'puzzle') p.score = towerCount(p.board);
    // Puzzle has no periodic offers: its single Ivy is granted at the start (S30).
    if (this.mode !== 'puzzle' && p.landedCount % MAGIC_EVERY === 0 && !p.offer) this.grantOffer(p);
  }

  // Rivals of `p` that are still playing.
  _rivals(p) {
    return this.players.filter((x) => x !== p && x.status === 'playing');
  }

  _darkTarget(p) {
    let best = null;
    for (const r of this._rivals(p)) if (!best || this.heightOf(r) > this.heightOf(best)) best = r;
    return best;
  }

  _pick(list) {
    return list[Math.min(list.length - 1, Math.floor(this.rand() * list.length))];
  }

  // [light, dark]; solo (no rival playing): two distinct light spells.
  // Puzzle offers a single Ivy card (S23.6); Race never offers Extra Life (S25).
  _rollOffer(p) {
    if (this.mode === 'puzzle') return ['ivy'];
    const lights = this.mode === 'race' ? LIGHT.filter((s) => s !== 'extraLife') : LIGHT;
    const light = this._pick(lights);
    if (!this._rivals(p).length) return [light, this._pick(lights.filter((s) => s !== light))];
    const r = this.rand();
    let dark;
    if (r < SUPER_DUPER_CHANCE) dark = 'superDuper';
    else if (r < SUPER_DUPER_CHANCE + SUPER_CHANCE) dark = 'super';
    else dark = this._pick(DARK);
    return [light, dark];
  }

  // Give `player` a pending offer (rolled when not supplied). One at a time.
  grantOffer(player, offer) {
    if (!player) return null;
    player.offer = offer ? offer.slice() : this._rollOffer(player);
    player.magicDelay = null;
    if (player === this.local) this.toast(t('magicReady'), 'good', player.id);
    return player.offer;
  }

  offerFor(player) {
    return player?.offer ?? null;
  }

  castMagic(index) {
    return this._cast(this.local, index);
  }

  _cast(p, index) {
    if (!p || !p.board || this.over || p.status !== 'playing' || !p.offer) return false;
    const name = p.offer[index];
    if (!name) return false;
    p.offer = null;
    p.magicDelay = null;
    const spell = t(`spell_${name}`);
    if (!isDark(name)) {
      castSpell(p.board, name, { rand: this.rand, onLife: () => this._gainLife(p) });
      p.snapshot = p.board.snapshot();
    } else {
      const target = this._darkTarget(p);
      if (target?.board) {
        castSpell(target.board, name, { rand: this.rand });
        target.snapshot = target.board.snapshot();
        if (target === this.local) this.toast(t('spellCastOnYou', { name: p.name, spell }), 'bad', target.id);
      } else if (target) {
        this.emit('castRemote', target.id, name);
      }
    }
    this.toast(t('youCast', { spell }), 'good', p.id);
    return true;
  }

  // Extra Life heart touched: +1 life up to the maximum (Survival only).
  _gainLife(p) {
    if (this.over || p.status !== 'playing') return;
    if (this.mode === 'survival' && p.lives < p.maxLives) p.lives++;
    this.toast(t('spell_extraLife'), 'good', p.id);
  }

  _botMagic(p, dt) {
    if (p.magicDelay == null) {
      const [lo, hi] = BOT_MAGIC_DELAY;
      p.magicDelay = lo + (hi - lo) * this.rand();
    }
    p.magicDelay -= dt;
    if (p.magicDelay > 1e-9) return;
    const rival = this._darkTarget(p);
    const choice = p.bot.chooseMagic(p.offer, {
      myHeight: this.heightOf(p),
      rivalHeight: rival ? this.heightOf(rival) : null,
      lives: p.lives,
    });
    this._cast(p, choice < 0 ? 0 : choice);
  }

  // A light spell received from the network never applies; dark spells hit
  // the local board.
  applyIncomingSpell(spell, fromName) {
    const me = this.local;
    if (!me?.board || this.over || me.status !== 'playing' || !isDark(spell)) return false;
    if (this.mode === 'puzzle' || this.classic) return false; // no dark magic in Puzzle/Classic
    castSpell(me.board, spell, { rand: this.rand });
    me.snapshot = me.board.snapshot();
    this.toast(t('spellCastOnYou', { name: fromName, spell: t(`spell_${spell}`) }), 'bad', me.id);
    return true;
  }

  // ---- online -------------------------------------------------------------

  _onlineSync() {
    const me = this.local;
    if (!me?.board) return;
    if (!me.resultSent && me.status !== 'playing') {
      me.resultSent = true;
      const result = {
        status: me.status,
        time: me.status === 'finished' ? me.finishTime : me.outTime,
      };
      if (this.scored) result.score = me.finalScore ?? me.score;
      this.emit('localResult', result);
    }
    if (this.lastStateAt == null || this.elapsed - this.lastStateAt >= STATE_INTERVAL - 1e-9) {
      this.lastStateAt = this.elapsed;
      const state = { snap: me.snapshot, height: me.height, lives: me.lives, status: me.status };
      // Puzzle: the live score travels so rivals can show it (S43).
      if (this.scored) state.score = me.finalScore ?? me.score;
      this.emit('localState', state);
    }
  }

  // The server decided the end: resolve ids to names and emit 'end' once.
  finishOnline({ winnerId, ranking = [] } = {}) {
    if (this.over) return;
    this.over = true;
    for (const p of this.players) if (p.board) p.board.frozen = true;
    const byId = (id) => this.players.find((p) => p.id === id);
    const ids = ranking.length ? ranking : this._ranked().map((p) => p.id);
    const winner = byId(winnerId) ?? byId(ids[0]);
    const title = winner && winner === this.local ? t('youWin') : t('youLose');
    const detail = winner ? t('winnerIs', { name: winner.name }) : '';
    const lines = ids.map((id, i) => {
      const p = byId(id);
      return p ? `${i + 1}. ${p.name} — ${this._info(p)}` : `${i + 1}. ${id}`;
    });
    this.emit('end', { title, detail, ranking: lines });
  }

  _raceRules(p, dt) {
    // Above the goal no new pieces appear (L16): the tower must hold on its own
    // during the countdown; if it drops below the goal, pieces come again.
    p.board.frozen = p.height >= this.goalHeight;
    if (p.height < this.goalHeight) {
      p.goalTimer = 0;
      return;
    }
    // Continuously at the goal; only settled time counts toward the hold.
    if (p.board.isSettled()) p.goalTimer += dt;
    if (p.goalTimer >= GOAL_HOLD - 1e-9) {
      p.status = 'finished';
      p.finishTime = this.elapsed;
      p.board.frozen = true;
    }
  }

  // Puzzle: the turn ends as soon as a placed piece touches the limit (S23.2).
  _puzzleRules(p) {
    if (p.board.getTowerHeight() < this.limitY - 1e-9) return;
    p.status = 'finished';
    p.finishTime = this.elapsed;
    // The pieces that touched the limit vanish and do not count (S28). Removing
    // them is not a fall: no point lost twice and no terrain raise.
    // They shatter on screen instead of just vanishing (S40).
    for (const piece of p.board.placedOrder.slice()) {
      if (piece.state === 'placed' && pieceTop(piece) >= this.limitY - 1e-9) {
        p.breaks.push(breakOf(piece));
        p.board.removePiece(piece, 'removed');
      }
    }
    p.score = towerCount(p.board);
    p.finalScore = p.score;
    p.offer = null; // a finished turn can no longer cast
    p.magicDelay = null;
    p.board.frozen = true;
    if (p.board.active) p.board.removePiece(p.board.active, 'removed');
    p.snapshot = p.board.snapshot();
    this.toast(`${t('finished')} — ${t('pieces')} ${p.finalScore}`, 'good', p.id);
  }

  // Classic: topping out ends that player's game (S47.3).
  _onTopOut(p) {
    if (this.over || p.status !== 'playing') return;
    p.score = p.board.score;
    p.finalScore = p.score;
    p.status = 'out';
    p.outTime = this.elapsed;
    p.snapshot = p.board.snapshot();
    this.toast(`${t('toppedOut')} — ${t('points')} ${p.finalScore}`, 'bad', p.id);
  }

  // Classic timed: when the time is up every local/bot game still running ends.
  _classicClock() {
    if (this.timeLimit == null || this.elapsed < this.timeLimit - 1e-9) return;
    for (const p of this.players) {
      if (!p.board || p.status !== 'playing') continue;
      p.score = p.board.score;
      p.finalScore = p.score;
      p.status = 'finished';
      p.finishTime = this.timeLimit;
      p.board.frozen = true;
      p.snapshot = p.board.snapshot();
      this.toast(`${t('timeUp')} — ${t('points')} ${p.finalScore}`, 'good', p.id);
    }
  }

  _onLost(p) {
    if (this.over || p.status !== 'playing') return;
    if (this.mode === 'puzzle') {
      // Score = pieces still on the tower (S35); a fall raises the terrain (S23.3),
      // once per collapse (S34).
      p.score = towerCount(p.board);
      if (this._costlyLoss(p)) p.board?.raisePlatform(1);
      return;
    }
    if (this.mode === 'survival' && this._costlyLoss(p)) {
      this.toast(t('lifeLost'), 'bad', p.id);
      this._loseLife(p);
    }
    // Race: a lost block just costs height; no alert (user request L14).
  }

  // True for the first loss of a collapse; later losses within LOSS_GRACE are free.
  _costlyLoss(p) {
    if (this.elapsed < (p.lossGraceUntil ?? -Infinity)) return false;
    p.lossGraceUntil = this.elapsed + LOSS_GRACE;
    return true;
  }

  _loseLife(p) {
    if (p.status !== 'playing') return;
    p.lives = Math.max(0, p.lives - 1);
    if (p.lives > 0) return;
    p.status = 'out';
    p.outTime = this.elapsed;
    if (p.board) {
      p.board.frozen = true;
      if (p.board.active) p.board.removePiece(p.board.active, 'removed');
    }
    this.toast(t('eliminated'), 'bad', p.id);
  }

  _checkEnd() {
    if (this.over) return;
    if (this.mode === 'race') {
      const finished = this.players.filter((p) => p.status === 'finished');
      if (finished.length) this._end();
      return;
    }
    if (this.mode === 'puzzle' || this.classic) {
      if (this.players.every((p) => p.status !== 'playing')) this._end();
      return;
    }
    const playing = this.players.filter((p) => p.status === 'playing');
    if (this.players.length === 1 ? playing.length === 0 : playing.length <= 1) this._end();
  }

  _ranked() {
    const list = this.players.slice();
    if (this.mode === 'race') {
      return list.sort((a, b) => {
        const fa = a.finishTime ?? Infinity;
        const fb = b.finishTime ?? Infinity;
        if (fa !== fb) return fa - fb;
        return this.heightOf(b) - this.heightOf(a);
      });
    }
    if (this.mode === 'puzzle') {
      const score = (p) => p.finalScore ?? p.score ?? 0;
      return list.sort((a, b) => score(b) - score(a) || (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity));
    }
    if (this.classic) {
      // Most points wins (S47.4); on a tie, the one who lasted longer.
      const score = (p) => p.finalScore ?? p.score ?? 0;
      const lasted = (p) => p.outTime ?? p.finishTime ?? this.elapsed;
      return list.sort((a, b) => score(b) - score(a) || lasted(b) - lasted(a));
    }
    const survivedFor = (p) => (p.status === 'out' ? p.outTime ?? 0 : Infinity);
    return list.sort((a, b) => survivedFor(b) - survivedFor(a) || this.heightOf(b) - this.heightOf(a));
  }

  _end() {
    this.over = true;
    for (const p of this.players) if (p.board) p.board.frozen = true;
    const ranked = this._ranked();
    const winner = ranked[0];
    const me = this.local;
    let title;
    let detail;
    if (this.mode === 'survival' && this.players.length === 1) {
      title = t('youLose');
      detail = t('survived', { time: fmtTime(me?.outTime ?? this.elapsed) });
    } else if (this.classic && this.players.length === 1) {
      // Solo Classic: how the game ended and the points made.
      title = me?.status === 'out' ? t('toppedOut') : t('timeUp');
      detail = `${t('points')} ${me?.finalScore ?? me?.score ?? 0}`;
    } else {
      title = winner === me ? t('youWin') : t('youLose');
      detail = t('winnerIs', { name: winner.name });
    }
    const ranking = ranked.map((p, i) => `${i + 1}. ${p.name} — ${this._info(p)}`);
    this.emit('end', { title, detail, ranking });
  }

  _info(p) {
    if (this.mode === 'puzzle') return `${t('pieces')} ${p.finalScore ?? p.score ?? 0}`;
    if (this.classic) return `${t('points')} ${p.finalScore ?? p.score ?? 0}`;
    if (this.mode === 'race') {
      return p.status === 'finished' ? `${t('finished')} ${fmtTime(p.finishTime)}` : `${this.heightOf(p).toFixed(1)}`;
    }
    return p.status === 'out' ? `${t('eliminated')} ${fmtTime(p.outTime ?? 0)}` : fmtTime(this.elapsed);
  }

  _ageBreaks(dt) {
    for (const p of this.players) {
      if (!p.breaks?.length) continue;
      for (const b of p.breaks) b.age += dt;
      p.breaks = p.breaks.filter((b) => b.age < b.duration - 1e-9);
    }
  }

  // Remote players (T9 online): state is pushed from the network, never simulated.
  // Puzzle: `score` is the rival's live score; once finished it is also its finalScore (S43).
  setRemoteState(playerId, { snap, status, height, lives, score } = {}) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.board) return;
    if (snap !== undefined) p.snapshot = snap;
    if (height != null) p.height = height;
    else if (snap?.height != null) p.height = snap.height;
    if (lives != null) p.lives = lives;
    if (Number.isFinite(score)) p.score = score;
    if (status && status !== p.status && p.status === 'playing') {
      p.status = status;
      if (status === 'finished') p.finishTime = this.elapsed;
      if (status === 'out') p.outTime = this.elapsed;
    }
    if (p.status !== 'playing' && Number.isFinite(score) && (p.status === 'finished' || this.classic)) {
      p.finalScore = score;
    }
  }

  overlayFor(player) {
    const o = { dead: player?.status === 'out' };
    if (this.mode === 'race') {
      o.goalY = this.goalHeight;
      o.goalLabel = t('goal');
      // Seconds the tower still has to hold above the goal (3, 2, 1), or null.
      const holding = player?.board && player.status === 'playing' && player.height >= this.goalHeight;
      o.countdown = holding ? Math.max(1, Math.ceil(GOAL_HOLD - player.goalTimer - 1e-9)) : null;
    }
    if (this.mode === 'puzzle') {
      o.limitY = this.limitY;
      o.limitLabel = t('limit');
    }
    // Snapshot fx works for local, bot and remote boards alike.
    const fx = player?.snapshot?.fx;
    o.mist = !!fx?.mist;
    o.grass = Array.isArray(fx?.grass) ? fx.grass : [];
    // Shattering pieces (S40): local and bot boards; remote boards have none.
    o.breaks = (player?.breaks ?? []).map((b) => ({ ...b }));
    return o;
  }

  control(action, arg) {
    const b = this.local?.board;
    if (!b || this.over || this.local.status !== 'playing') return;
    if (action === 'left') b.move(-1);
    else if (action === 'right') b.move(1);
    else if (action === 'rotate') b.rotate(1);
    else if (action === 'rotateCcw') b.rotate(-1);
    else if (action === 'drop') b.setSoftDrop(arg);
  }
}

// Highest point of a piece's fixtures (world coordinates).
function pieceTop(piece) {
  let top = -Infinity;
  const xf = piece.body.getTransform();
  const aabb = new AABB();
  for (let f = piece.body.getFixtureList(); f; f = f.getNext()) {
    f.getShape().computeAABB(aabb, xf, 0);
    top = Math.max(top, aabb.upperBound.y);
  }
  return top;
}

// Snapshot of a piece about to shatter (S40): world centres of its cells, the
// block size and angle, its colour, and the animation clock.
function breakOf(piece) {
  const pos = piece.body.getPosition();
  const a = piece.body.getAngle();
  const c = Math.cos(a);
  const s = Math.sin(a);
  const k = piece.scale || 1;
  const cells = piece.cells.map(([cx, cy]) => [pos.x + cx * k * c - cy * k * s, pos.y + cx * k * s + cy * k * c]);
  return { id: piece.id, cells, size: k, angle: a, color: piece.color, age: 0, duration: BREAK_DURATION };
}

// Landed pieces still on a player's tower: the Puzzle score (S35).
function towerCount(board) {
  return board ? board.pieces.filter((piece) => piece.state === 'placed').length : 0;
}
