import { describe, it, expect, beforeAll } from 'vitest';
import { setLang, t } from '../client/src/i18n.js';
import {
  soundForEvent,
  RECIPES,
  createAudio,
  attachMatchSounds,
  MUTE_KEY,
} from '../client/src/audio.js';

beforeAll(() => setLang('en'));

function memoryStorage(init = {}) {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => (data[k] = String(v)),
  };
}

// Minimal Web Audio stand-in that records the nodes it creates.
function fakeAudioContextCtor(log) {
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  return class {
    constructor() {
      this.currentTime = 0;
      this.sampleRate = 8000;
      this.destination = {};
      this.state = 'suspended';
      log.created = (log.created || 0) + 1;
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    createOscillator() {
      log.osc = (log.osc || 0) + 1;
      return { type: 'square', frequency: param(), connect() {}, start() {}, stop() {} };
    }
    createGain() {
      return { gain: param(), connect() {} };
    }
    createBuffer(ch, len) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createBufferSource() {
      log.noise = (log.noise || 0) + 1;
      return { buffer: null, connect() {}, start() {}, stop() {} };
    }
  };
}

describe('soundForEvent (pure event -> sound id mapping)', () => {
  const cases = [
    ['control', { action: 'left' }, 'move'],
    ['control', { action: 'right' }, 'move'],
    ['control', { action: 'rotate' }, 'rotate'],
    ['control', { action: 'rotateCcw' }, 'rotate'],
    ['control', { action: 'drop', arg: true }, 'drop'],
    ['control', { action: 'drop', arg: false }, null],
    ['cast', { ok: true }, 'cast'],
    ['cast', { ok: false }, null],
    ['landed', {}, 'land'],
    ['lost', {}, 'lost'],
    ['countdown', { value: 3 }, 'countdown'],
    ['countdown', { value: null }, null],
    ['goal', {}, 'goal'],
    ['unknown', {}, null],
  ];
  it.each(cases)('%s %j -> %s', (type, data, id) => {
    expect(soundForEvent(type, data)).toBe(id);
  });

  it('maps toasts by their translated text', () => {
    expect(soundForEvent('toast', { text: t('magicReady') })).toBe('magic');
    expect(soundForEvent('toast', { text: t('lifeLost') })).toBe('lifeLost');
    expect(soundForEvent('toast', { text: t('eliminated') })).toBe('eliminated');
    expect(soundForEvent('toast', { text: `${t('finished')} — ${t('pieces')} 7` })).toBe('turnDone');
    expect(soundForEvent('toast', { text: t('spellCastOnYou', { name: 'Bot 1', spell: 'Mist' }) })).toBe('curse');
    expect(soundForEvent('toast', { text: t('spell_extraLife') })).toBe('heart');
    expect(soundForEvent('toast', { text: t('youCast', { spell: 'Ivy' }) })).toBe(null); // cast covered by castMagic
    setLang('es');
    expect(soundForEvent('toast', { text: t('magicReady') })).toBe('magic');
    expect(soundForEvent('toast', { text: t('spellCastOnYou', { name: 'Ana', spell: 'Niebla' }) })).toBe('curse');
    setLang('en');
  });

  it('maps the match end to win or lose', () => {
    expect(soundForEvent('end', { title: t('youWin') })).toBe('win');
    expect(soundForEvent('end', { title: t('youLose') })).toBe('lose');
  });

  it('has a synth recipe for every sound it can return', () => {
    for (const id of ['move', 'rotate', 'drop', 'cast', 'land', 'lost', 'countdown', 'goal', 'magic',
      'lifeLost', 'eliminated', 'turnDone', 'curse', 'heart', 'win', 'lose', 'toggle']) {
      expect(Array.isArray(RECIPES[id]) && RECIPES[id].length > 0, id).toBe(true);
    }
  });
});

describe('createAudio', () => {
  it('persists the mute toggle in localStorage', () => {
    const storage = memoryStorage();
    const a = createAudio({ storage, AudioContextCtor: null });
    expect(a.isMuted()).toBe(false);
    expect(a.toggleMuted()).toBe(true);
    expect(storage.data[MUTE_KEY]).toBe('1');
    expect(createAudio({ storage, AudioContextCtor: null }).isMuted()).toBe(true);
    a.setMuted(false);
    expect(storage.data[MUTE_KEY]).toBe('0');
    expect(createAudio({ storage, AudioContextCtor: null }).isMuted()).toBe(false);
  });

  it('never throws without AudioContext (Node) or when it fails', () => {
    const plain = createAudio({ storage: memoryStorage() });
    expect(() => {
      plain.unlock();
      for (const id of Object.keys(RECIPES)) plain.play(id);
      plain.play('nope');
    }).not.toThrow();
    const broken = createAudio({
      storage: memoryStorage(),
      AudioContextCtor: class { constructor() { throw new Error('no audio'); } },
    });
    expect(() => { broken.unlock(); broken.play('land'); }).not.toThrow();
    const noStorage = createAudio({ storage: null, AudioContextCtor: null });
    expect(() => noStorage.toggleMuted()).not.toThrow();
  });

  it('creates the AudioContext only on unlock (user gesture) and stays silent when muted', () => {
    const log = {};
    const a = createAudio({ storage: memoryStorage(), AudioContextCtor: fakeAudioContextCtor(log) });
    a.play('land');
    expect(log.created).toBeUndefined();
    a.unlock();
    expect(log.created).toBe(1);
    a.play('rotate');
    a.play('lost');
    expect(log.osc + (log.noise || 0)).toBeGreaterThan(0);
    const before = { ...log };
    a.setMuted(true);
    a.play('win');
    expect(log).toEqual(before);
  });
});

// Fake emitters shaped like Match / Board (L4 API).
function fakeMatch() {
  const listeners = {};
  const boardListeners = {};
  const board = {
    active: {},
    on(evt, fn) {
      (boardListeners[evt] ||= []).push(fn);
      return () => (boardListeners[evt] = boardListeners[evt].filter((f) => f !== fn));
    },
    fire(evt, ...a) { for (const fn of boardListeners[evt] || []) fn(...a); },
  };
  const calls = [];
  const m = {
    over: false,
    mode: 'race',
    local: { id: 'me', status: 'playing', board },
    countdown: null,
    on(evt, fn) { (listeners[evt] ||= []).push(fn); },
    fire(evt, ...a) { for (const fn of listeners[evt] || []) fn(...a); },
    control(action, arg) { calls.push(['control', action, arg]); },
    castMagic(i) { calls.push(['cast', i]); return i === 0; },
    update(dt) { calls.push(['update', dt]); },
    overlayFor() { return { countdown: m.countdown }; },
  };
  return { m, board, calls };
}

describe('attachMatchSounds', () => {
  it('plays sounds for controls, magic, board, toast, countdown and end events', () => {
    const { m, board, calls } = fakeMatch();
    const played = [];
    const detach = attachMatchSounds(m, (id) => played.push(id));
    m.control('left');
    m.control('rotate');
    m.control('drop', true);
    m.control('drop', false);
    expect(m.castMagic(0)).toBe(true);
    expect(m.castMagic(1)).toBe(false);
    board.fire('landed', {});
    board.fire('lost', {});
    m.fire('toast', t('magicReady'), 'good', 'me');
    m.fire('toast', t('magicReady'), 'good', 'bot1'); // other players are silent
    m.update(0.1);
    m.countdown = 3;
    m.update(0.1);
    m.update(0.1); // same value: no repeat
    m.countdown = 2;
    m.update(0.1);
    m.countdown = null;
    m.local.status = 'finished';
    m.update(0.1);
    m.fire('end', { title: t('youWin') });
    expect(played).toEqual(['move', 'rotate', 'drop', 'cast', 'land', 'lost', 'magic',
      'countdown', 'countdown', 'goal', 'win']);
    expect(calls.filter((c) => c[0] === 'control')).toHaveLength(4); // originals still run
    expect(calls.filter((c) => c[0] === 'update')).toHaveLength(5);

    detach();
    played.length = 0;
    m.control('left');
    board.fire('landed', {});
    m.fire('toast', t('lifeLost'), 'bad', 'me');
    m.fire('end', { title: t('youLose') });
    expect(played).toEqual([]);
    expect(calls.filter((c) => c[0] === 'control')).toHaveLength(5);
  });

  it('stays silent for controls while paused or when the player is not playing', () => {
    const { m } = fakeMatch();
    const played = [];
    let paused = true;
    attachMatchSounds(m, (id) => played.push(id), { isPaused: () => paused });
    m.control('left');
    paused = false;
    m.local.status = 'out';
    m.control('left');
    expect(played).toEqual([]);
  });

  it('tolerates matches without a local board (spectator-like)', () => {
    const played = [];
    const m = { on() {}, local: null };
    expect(() => attachMatchSounds(m, (id) => played.push(id))()).not.toThrow();
  });
});
