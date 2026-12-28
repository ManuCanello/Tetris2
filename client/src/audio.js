// Retro (NES-style) sound effects synthesized with the Web Audio API (S42).
// No audio files: every sound is a short recipe of square/triangle notes and
// noise bursts. The module never throws: without AudioContext (Node tests, old
// browsers) or before the first user gesture (autoplay policy) play() no-ops.

import { t } from './i18n.js';

export const MUTE_KEY = 'tetris2.muted';

// Note: {f: Hz, to?: Hz (pitch sweep), d: seconds, at?: delay, type?, vol?}
// Noise burst: {noise: true, d, at?, vol?}
const seq = (freqs, step, d, extra = {}) => freqs.map((f, i) => ({ f, d, at: i * step, ...extra }));

export const RECIPES = {
  move: [{ f: 220, d: 0.03, vol: 0.05 }],
  rotate: [{ f: 440, to: 660, d: 0.05, vol: 0.06 }],
  drop: [{ f: 300, to: 120, d: 0.08, vol: 0.05 }],
  land: [
    { noise: true, d: 0.06, vol: 0.1 },
    { f: 110, to: 55, d: 0.09, type: 'triangle', vol: 0.3 },
  ],
  lost: [
    { f: 520, to: 70, d: 0.4, vol: 0.08 },
    { noise: true, d: 0.25, at: 0.1, vol: 0.06 },
  ],
  countdown: [{ f: 880, d: 0.09, vol: 0.09 }],
  goal: seq([523, 659, 784, 1047], 0.08, 0.1, { vol: 0.09 }),
  magic: seq([1047, 1319, 1568, 2093], 0.05, 0.06, { vol: 0.06 }),
  cast: [
    { f: 400, to: 1600, d: 0.2, vol: 0.07 },
    { f: 800, to: 2400, d: 0.15, at: 0.05, type: 'triangle', vol: 0.15 },
  ],
  curse: [
    { f: 600, to: 150, d: 0.3, vol: 0.07 },
    { f: 300, to: 75, d: 0.3, at: 0.1, vol: 0.07 },
  ],
  heart: seq([784, 1047], 0.07, 0.08, { vol: 0.08 }),
  lifeLost: seq([392, 330, 262], 0.12, 0.12, { vol: 0.09 }),
  eliminated: seq([330, 262, 196, 131], 0.15, 0.15, { vol: 0.09 }),
  turnDone: seq([523, 784, 1047], 0.09, 0.1, { vol: 0.09 }),
  win: [
    ...seq([523, 659, 784], 0.1, 0.1, { vol: 0.09 }),
    { f: 1047, d: 0.35, at: 0.3, vol: 0.09 },
    { f: 262, d: 0.65, type: 'triangle', vol: 0.25 },
  ],
  lose: [
    ...seq([392, 370, 349], 0.16, 0.15, { vol: 0.09 }),
    { f: 330, to: 300, d: 0.45, at: 0.48, vol: 0.09 },
  ],
  toggle: [{ f: 660, d: 0.05, vol: 0.06 }],
};

// True when `text` is the translation of `key` with any {vars} filled in.
function matchesTemplate(text, key, tr) {
  const parts = tr(key).split(/\{\w+\}/);
  const re = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+');
  return new RegExp(`^${re}$`).test(text);
}

// Pure mapping from a game event to a sound id (or null for silence).
export function soundForEvent(type, data = {}, tr = t) {
  switch (type) {
    case 'control':
      if (data.action === 'left' || data.action === 'right') return 'move';
      if (data.action === 'rotate' || data.action === 'rotateCcw') return 'rotate';
      if (data.action === 'drop') return data.arg ? 'drop' : null;
      return null;
    case 'cast':
      return data.ok ? 'cast' : null;
    case 'landed':
      return 'land';
    case 'lost':
      return 'lost';
    case 'countdown':
      return data.value != null ? 'countdown' : null;
    case 'goal':
      return 'goal';
    case 'end':
      return data.title === tr('youWin') ? 'win' : 'lose';
    case 'toast': {
      const text = String(data.text ?? '');
      if (text === tr('magicReady')) return 'magic';
      if (text === tr('lifeLost')) return 'lifeLost';
      if (text === tr('eliminated')) return 'eliminated';
      if (text === tr('spell_extraLife')) return 'heart';
      if (text.startsWith(`${tr('finished')} — `)) return 'turnDone';
      if (matchesTemplate(text, 'spellCastOnYou', tr)) return 'curse';
      return null;
    }
    default:
      return null;
  }
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// Synth + persisted mute flag. The AudioContext is created by unlock(), which
// the caller runs from a user gesture.
export function createAudio({
  storage = defaultStorage(),
  AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext,
} = {}) {
  let muted = false;
  try {
    muted = storage?.getItem(MUTE_KEY) === '1';
  } catch {
    muted = false;
  }
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let failed = false;
  const lastAt = {};

  function unlock() {
    if (failed || !AudioContextCtor) return;
    try {
      if (!ctx) {
        ctx = new AudioContextCtor();
        master = ctx.createGain();
        master.gain.value = 0.5;
        master.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume?.()?.catch?.(() => {});
    } catch {
      failed = true;
      ctx = null;
    }
  }

  function noise() {
    if (!noiseBuf) {
      const len = Math.floor(ctx.sampleRate * 0.5);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() < 0.5 ? -1 : 1;
    }
    return noiseBuf;
  }

  function play(id) {
    const recipe = RECIPES[id];
    if (muted || !ctx || !recipe) return;
    try {
      const now = ctx.currentTime;
      // A collapse fires many identical events at once: one sound per 50 ms.
      if (lastAt[id] != null && now - lastAt[id] < 0.05 && now >= lastAt[id]) return;
      lastAt[id] = now;
      for (const n of recipe) {
        const t0 = now + (n.at ?? 0);
        const end = t0 + n.d;
        const g = ctx.createGain();
        g.gain.setValueAtTime(n.vol ?? 0.1, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, end);
        g.connect(master);
        let src;
        if (n.noise) {
          src = ctx.createBufferSource();
          src.buffer = noise();
        } else {
          src = ctx.createOscillator();
          src.type = n.type ?? 'square';
          src.frequency.setValueAtTime(n.f, t0);
          if (n.to) src.frequency.exponentialRampToValueAtTime(n.to, end);
        }
        src.connect(g);
        src.start(t0);
        src.stop(end + 0.01);
      }
    } catch {
      // Audio is decoration: never break the game.
    }
  }

  function setMuted(next) {
    muted = !!next;
    try {
      storage?.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // storage unavailable (private mode): keep the in-memory flag
    }
    return muted;
  }

  return {
    unlock,
    play,
    isMuted: () => muted,
    setMuted,
    toggleMuted: () => setMuted(!muted),
  };
}

// Listen to one match instance (L4 Match/Board API) and play sounds through
// `play(id)`. Controls and magic are observed by wrapping the instance's
// control/castMagic/update. Returns detach(), which restores them and silences
// every listener (Match.on has no unsubscribe).
export function attachMatchSounds(match, play, { isPaused = () => false } = {}) {
  let live = true;
  const emit = (type, data) => {
    if (!live) return;
    const id = soundForEvent(type, data);
    if (id) play(id);
  };
  const local = match?.local ?? null;
  const offs = [];
  const restores = [];

  const wrap = (name, make) => {
    const orig = match?.[name];
    if (typeof orig !== 'function') return;
    const own = Object.prototype.hasOwnProperty.call(match, name);
    match[name] = make(orig);
    restores.push(() => {
      if (own) match[name] = orig;
      else delete match[name];
    });
  };

  const canPlay = () => !isPaused() && !match.over && local?.status === 'playing';

  wrap('control', (orig) => function (action, arg) {
    const ok = canPlay() && !!local?.board?.active;
    const r = orig.call(this, action, arg);
    if (ok) emit('control', { action, arg });
    return r;
  });
  wrap('castMagic', (orig) => function (index) {
    const r = orig.call(this, index);
    emit('cast', { ok: !!r });
    return r;
  });
  let lastCountdown = null;
  let lastStatus = local?.status;
  wrap('update', (orig) => function (dt) {
    const r = orig.call(this, dt);
    const cd = match.overlayFor?.(local)?.countdown ?? null;
    if (cd !== lastCountdown && cd != null) emit('countdown', { value: cd });
    lastCountdown = cd;
    const status = local?.status;
    if (match.mode === 'race' && lastStatus === 'playing' && status === 'finished') emit('goal', {});
    lastStatus = status;
    return r;
  });

  match?.on?.('toast', (text, kind, playerId) => {
    if (playerId && playerId !== local?.id) return;
    emit('toast', { text });
  });
  match?.on?.('end', (result) => emit('end', result ?? {}));

  const board = local?.board;
  if (board?.on) {
    for (const evt of ['landed', 'lost']) {
      const off = board.on(evt, () => emit(evt, {}));
      if (typeof off === 'function') offs.push(off);
    }
  }

  return function detach() {
    live = false;
    for (const off of offs) off();
    for (const restore of restores) restore();
  };
}
