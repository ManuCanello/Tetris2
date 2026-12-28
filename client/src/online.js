// Online play: lobby controller for #screen-online and the networked match session.
// The pure helpers (lobbyView, errorKey, matchPlayers, toStateMsg, createSession) run without a DOM.
import { t } from './i18n.js';
import { Net } from './net.js';
import { Match } from './game/match.js';
import { bindEndChoice, endConditionText } from './ui/endChoice.js';
import { MAX_HEIGHT, MAX_LIVES, MAX_NAME, MAX_SCORE, MIN_SCORE } from '../../shared/protocol.js';

export const NAME_KEY = 'tetris2.name';

const ERROR_KEYS = { notFound: 'roomNotFound', full: 'roomFull', started: 'roomStarted' };

// Server error code -> i18n key (null for codes the lobby does not surface, e.g. badRequest).
export function errorKey(code) {
  return Object.hasOwn(ERROR_KEYS, code) ? ERROR_KEYS[code] : null;
}

// What the lobby should show for a `room` message from the point of view of `myId`.
export function lobbyView(room, myId) {
  if (!room || !room.code) return { inRoom: false };
  const isHost = room.hostId === myId;
  const players = (room.players || []).map((p) => ({ id: p.id, name: p.name, host: p.id === room.hostId, you: p.id === myId }));
  let hintKey = 'hostStarts';
  if (isHost) hintKey = players.length < 2 ? 'waitingPlayers' : null;
  // Classic end condition (S47.3): the host picks it, guests see the choice.
  const classic = room.mode === 'classic';
  const timeLimit = classic && Number.isFinite(room.timeLimit) ? room.timeLimit : null;
  return {
    inRoom: true, code: room.code, mode: room.mode, started: !!room.started, isHost, players,
    showModeChoice: isHost, showStart: isHost, hintKey,
    timeLimit, showTimeChoice: classic && isHost, showTimeInfo: classic && !isHost,
  };
}

export function playerLabel(p, youText) {
  return `${p.host ? '★ ' : ''}${p.name}${p.you ? ` (${youText})` : ''}`;
}

export function matchPlayers(players, myId) {
  return players.map((p) => ({ id: p.id, name: p.name, type: p.id === myId ? 'local' : 'remote' }));
}

const clamp = (v, min, max) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min);

// Match 'localState' payload -> protocol `state` payload (kept inside the server's ranges).
// Puzzle states also carry the live score (S43), as an integer in the protocol range.
export function toStateMsg({ snap, height, lives, status, score }) {
  const msg = {
    snap,
    height: clamp(height, 0, MAX_HEIGHT),
    lives: lives == null ? null : clamp(lives, 0, MAX_LIVES),
    status,
  };
  if (score !== undefined) msg.score = Math.round(clamp(score, MIN_SCORE, MAX_SCORE));
  return msg;
}

// Builds the online Match for a `start` message and wires it to the connection both ways.
export function createSession({ start, myId, net, MatchClass = Match }) {
  const players = matchPlayers(start.players, myId);
  const names = new Map(players.map((p) => [p.id, p.name]));
  const opts = { mode: start.mode, seed: start.seed, online: true, players };
  // Classic: every client uses the end condition from the start message (S47.3).
  if (start.mode === 'classic') opts.timeLimit = start.timeLimit ?? null;
  const match = new MatchClass(opts);
  let active = true;
  let ended = false;
  match.on('localState', (s) => {
    const snapOk = s?.snap !== null && typeof s?.snap === 'object' && !Array.isArray(s.snap);
    if (active && snapOk) net.send('state', toStateMsg(s));
  });
  match.on('localResult', (r) => {
    if (!active) return;
    const msg = { status: r.status, time: r.time };
    // Puzzle score (landed - lost) may be negative; it travels as-is within the protocol range.
    if (r.score !== undefined) msg.score = Math.round(clamp(r.score, MIN_SCORE, MAX_SCORE));
    net.send('result', msg);
  });
  match.on('castRemote', (target, spell) => { if (active) net.send('spell', { target, spell }); });
  const offs = [
    net.on('state', (m) => {
      const state = { snap: m.snap, height: m.height, lives: m.lives, status: m.status };
      if (m.score !== undefined) state.score = m.score; // Puzzle rival score (S43)
      match.setRemoteState(m.from, state);
    }),
    net.on('spell', (m) => match.applyIncomingSpell(m.spell, names.get(m.from) ?? '?')),
    net.on('ended', (m) => {
      if (ended) return;
      ended = true;
      match.finishOnline({ winnerId: m.winnerId, ranking: m.ranking });
    }),
  ];
  return {
    match,
    players,
    dispose() {
      if (!active) return;
      active = false;
      offs.forEach((off) => off());
    },
  };
}

function globalToast(text) {
  const box = document.getElementById('global-toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast bad';
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 2300);
}

// Wires #screen-online. Returns { open, handleQuit }; handleQuit() is called when the game
// screen is left and returns true when it routed back to the online room.
export function initOnline({ game, show }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    open: $('btn-online'), name: $('in-name'), code: $('in-code'), create: $('btn-create-room'), join: $('btn-join-room'),
    joinForm: $('online-join'), roomBox: $('online-room'), roomCode: $('room-code'), players: $('room-players'),
    modeChoice: $('online-mode-choice'), hint: $('room-hint'), start: $('btn-start-online'), error: $('online-error'),
    back: $('btn-online-back'), endChoice: $('online-end-choice'), endInfo: $('room-end-info'),
  };
  let net = null;
  let room = null;
  let session = null;
  let busy = false;

  el.name.value = globalThis.localStorage?.getItem(NAME_KEY) || '';
  const setError = (text) => { el.error.textContent = text || ''; };
  const myName = () => el.name.value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME) || t('you');

  function render() {
    const v = lobbyView(room, net?.id);
    el.joinForm.classList.toggle('hidden', v.inRoom);
    el.roomBox.classList.toggle('hidden', !v.inRoom);
    if (!v.inRoom) return;
    el.roomCode.textContent = v.code;
    el.players.innerHTML = '';
    for (const p of v.players) {
      const li = document.createElement('li');
      li.textContent = playerLabel(p, t('you'));
      li.classList.toggle('me', p.you);
      el.players.appendChild(li);
    }
    el.modeChoice.classList.toggle('hidden', !v.showModeChoice);
    el.modeChoice.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('selected', b.dataset.mode === v.mode));
    // Classic end condition (S47.3): the host picks it, guests read it.
    el.endChoice?.classList.toggle('hidden', !v.showTimeChoice);
    if (v.showTimeChoice) endChoice?.set(v.timeLimit);
    el.endInfo?.classList.toggle('hidden', !v.showTimeInfo);
    if (v.showTimeInfo) el.endInfo.textContent = `${t('endCondition')}: ${endConditionText(v.timeLimit)}`;
    el.start.classList.toggle('hidden', !v.showStart);
    el.hint.classList.toggle('hidden', !v.hintKey);
    if (v.hintKey) {
      el.hint.dataset.i18n = v.hintKey; // keeps the language switch working
      el.hint.textContent = t(v.hintKey);
    }
  }

  function startMatch(n, msg) {
    session?.dispose();
    session = createSession({ start: msg, myId: n.id, net: n });
    setError('');
    show('game');
    game.start(session.match);
  }

  function onConnectionLost(n) {
    if (net !== n) return;
    net = null;
    room = null;
    render();
    const inGame = !!session;
    session?.dispose();
    session = null;
    if (inGame) game.quit(); // routes through handleQuit -> false -> menu
    show('menu');
    globalToast(t('connectionLost'));
  }

  async function ensureNet() {
    if (net?.connected) return net;
    net?.close();
    const n = new Net();
    net = n;
    setError(t('connecting'));
    n.on('room', (m) => { if (net === n) { room = m.code ? m : null; render(); } });
    n.on('error', (m) => {
      const key = errorKey(m.code);
      if (key && net === n && !session) setError(t(key));
    });
    n.on('start', (m) => { if (net === n) startMatch(n, m); });
    n.on('close', () => onConnectionLost(n));
    try {
      await n.connect();
    } catch {
      if (net === n) { net = null; setError(t('connectionLost')); }
      return null;
    }
    if (net !== n) return null;
    setError('');
    return n;
  }

  async function enter(action) {
    if (busy) return;
    busy = true;
    try {
      globalThis.localStorage?.setItem(NAME_KEY, el.name.value.trim());
      const n = await ensureNet();
      if (!n) return;
      setError('');
      n.send('hello', { name: myName() });
      action(n);
    } finally {
      busy = false;
    }
  }

  function join() {
    const code = el.code.value.trim().toUpperCase();
    if (code) enter((n) => n.send('join', { code }));
  }

  function leave() {
    if (net) {
      if (room) net.send('leave');
      net.close();
    }
    net = null;
    room = null;
    session?.dispose();
    session = null;
    setError('');
    render();
  }

  function open() {
    setError('');
    render();
    show('online');
  }

  function handleQuit() {
    if (!session) return false;
    session.dispose();
    session = null;
    if (!net?.connected) return false;
    render();
    show('online');
    return true;
  }

  el.open?.addEventListener('click', open);
  el.create.addEventListener('click', () => enter((n) => n.send('create')));
  el.join.addEventListener('click', join);
  el.code.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  const isHost = () => net && room && room.hostId === net.id;
  el.modeChoice.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    if (!isHost()) return;
    const mode = b.dataset.mode;
    // Classic keeps the end condition picked in the lobby.
    net.send('mode', mode === 'classic' ? { mode, timeLimit: endChoice?.current() ?? null } : { mode });
  }));
  const endChoice = el.endChoice ? bindEndChoice(el.endChoice, (timeLimit) => {
    if (isHost() && room.mode === 'classic') net.send('mode', { mode: 'classic', timeLimit });
  }) : null;
  el.start.addEventListener('click', () => net?.send('start'));
  el.back.addEventListener('click', () => { leave(); show('menu'); });
  render();

  return { open, handleQuit, leave };
}
