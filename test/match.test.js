import { describe, it, expect } from 'vitest';
import { Match, fmtTime, BREAK_DURATION } from '../client/src/game/match.js';
import { DT, BASE_FALL_SPEED } from '../client/src/game/board.js';
import { t } from '../client/src/i18n.js';

function record(match) {
  const toasts = [];
  const ends = [];
  match.on('toast', (...args) => toasts.push(args));
  match.on('end', (r) => ends.push(r));
  return { toasts, ends };
}

function runUntil(match, cond, maxSeconds = 60) {
  for (let s = 0; s < maxSeconds; s += DT) {
    match.update(DT);
    if (cond()) return true;
  }
  return false;
}

function run(match, seconds) {
  for (let s = 0; s < seconds; s += DT) match.update(DT);
}

// Push the active piece far beside the platform so it falls into the void.
function pushOff(match, player) {
  runUntil(match, () => player.board.active, 5);
  const a = player.board.active;
  a.body.setPosition({ x: 14, y: a.body.getPosition().y });
  return a;
}

describe('race mode (S5.3)', () => {
  it('a player wins after holding the goal height for 3 s and end fires once', () => {
    const m = new Match({ mode: 'race', seed: 4, goalHeight: 2 });
    const { ends } = record(m);
    const me = m.local;
    expect(me.lives).toBeNull();
    expect(m.overlayFor(me)).toMatchObject({ goalY: 2, goalLabel: t('goal'), dead: false });
    expect(m.overlayFor(me).limitY).toBeUndefined();
    let reachedAt = null;
    const done = runUntil(m, () => {
      if (reachedAt == null && me.board.getTowerHeight() >= 2) reachedAt = m.elapsed;
      return m.over;
    }, 90);
    expect(done).toBe(true);
    expect(reachedAt).not.toBeNull();
    expect(me.status).toBe('finished');
    expect(me.finishTime - reachedAt).toBeGreaterThanOrEqual(3 - DT - 1e-6);
    expect(me.board.frozen).toBe(true);
    expect(ends).toHaveLength(1);
    expect(ends[0].title).toBe(t('youWin'));
    expect(ends[0].detail).toBe(t('winnerIs', { name: me.name }));
    expect(ends[0].ranking).toHaveLength(1);
    expect(ends[0].ranking[0]).toContain(me.name);
    run(m, 1);
    expect(ends).toHaveLength(1);
  });

  it('does not win when the tower drops below the goal before 3 s', () => {
    const m = new Match({ mode: 'race', seed: 4, goalHeight: 2 });
    const { ends, toasts } = record(m);
    const me = m.local;
    expect(runUntil(m, () => me.board.getTowerHeight() >= 2, 60)).toBe(true);
    run(m, 1);
    expect(me.status).toBe('playing');
    // Collapse: every block leaves the tower and no new pieces come.
    me.board.frozen = true;
    for (const p of me.board.pieces.slice()) me.board.removePiece(p, 'removed');
    expect(me.board.getTowerHeight()).toBe(0);
    run(m, 5);
    expect(me.status).toBe('playing');
    expect(me.finishTime).toBeNull();
    expect(m.over).toBe(false);
    expect(ends).toHaveLength(0);
    expect(toasts.filter((x) => x[0] === t('youWin'))).toHaveLength(0);
  });

  it('shows a 3-2-1 countdown while the tower holds above the goal (S14)', () => {
    const m = new Match({ mode: 'race', seed: 3, goalHeight: 2 });
    const me = m.local;
    expect(m.overlayFor(me).countdown).toBeNull();
    const seen = new Set();
    runUntil(m, () => {
      const c = m.overlayFor(me).countdown;
      if (c != null) seen.add(c);
      if (me.height < m.goalHeight) expect(c).toBeNull();
      else if (c != null) expect(c).toBe(Math.ceil(3 - me.goalTimer - 1e-9));
      return me.status === 'finished';
    }, 60);
    expect(me.status).toBe('finished');
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });

  it('stops spawning pieces while the tower is above the goal and resumes below it (S17)', () => {
    const m = new Match({ mode: 'race', seed: 3, goalHeight: 2 });
    const me = m.local;
    const b = me.board;
    expect(runUntil(m, () => me.height >= 2 && !b.active, 60)).toBe(true);
    let spawns = 0;
    b.on('spawn', () => spawns++);
    run(m, 1.5); // above the goal, counting down: no new piece may appear
    expect(me.height).toBeGreaterThanOrEqual(2);
    expect(spawns).toBe(0);
    expect(b.active).toBeNull();
    // The tower drops below the goal: pieces come again.
    for (const p of b.placedOrder.slice()) b.removePiece(p, 'removed');
    run(m, 1);
    expect(spawns).toBeGreaterThan(0);
    expect(me.status).toBe('playing');
  });

  it('a lost block only costs height in race and shows no alert', () => {
    const m = new Match({ mode: 'race', seed: 9 });
    const { toasts } = record(m);
    const me = m.local;
    const piece = pushOff(m, me);
    expect(runUntil(m, () => piece.state === 'lost', 20)).toBe(true);
    run(m, 0.5);
    expect(toasts).toEqual([]);
    expect(me.lives).toBeNull();
    expect(me.status).toBe('playing');
  });

  it('a remote finisher ends the race and the local player loses', () => {
    const m = new Match({
      mode: 'race',
      seed: 2,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'r1', name: 'Ana', type: 'remote' },
      ],
    });
    const { ends } = record(m);
    const remote = m.players[1];
    expect(remote.board).toBeNull();
    m.update(DT);
    m.setRemoteState('r1', { snap: { pieces: [], height: 20 }, status: 'finished', height: 20 });
    expect(remote.snapshot).toEqual({ pieces: [], height: 20 });
    m.update(DT);
    expect(ends).toHaveLength(1);
    expect(ends[0].title).toBe(t('youLose'));
    expect(ends[0].detail).toBe(t('winnerIs', { name: 'Ana' }));
    expect(ends[0].ranking[0]).toContain('Ana');
    expect(ends[0].ranking[1]).toContain('You');
  });
});

describe('survival mode (S5.4)', () => {
  it('starts with 3 lives and shows no limit line (lives are the only limit)', () => {
    const m = new Match({ mode: 'survival', seed: 1 });
    const me = m.local;
    expect(me.lives).toBe(3);
    expect(me.maxLives).toBe(3);
    expect(m.overlayFor(me)).toMatchObject({ dead: false });
    expect(m.overlayFor(me).limitY).toBeUndefined();
    expect(m.overlayFor(me).limitLabel).toBeUndefined();
    expect(m.overlayFor(me).goalY).toBeUndefined();
  });

  it('each lost piece costs one life with a lifeLost toast', () => {
    const m = new Match({ mode: 'survival', seed: 9 });
    const { toasts, ends } = record(m);
    const me = m.local;
    const piece = pushOff(m, me);
    expect(runUntil(m, () => me.lives < 3, 20)).toBe(true);
    expect(piece.state).toBe('lost');
    expect(me.lives).toBe(2);
    expect(me.status).toBe('playing');
    expect(toasts).toContainEqual([t('lifeLost'), 'bad', 'me']);
    expect(ends).toHaveLength(0);
  });

  it('reaching 0 lives puts the solo player out and ends once with the survived time', () => {
    const m = new Match({ mode: 'survival', seed: 9 });
    const { ends } = record(m);
    const me = m.local;
    for (let lives = 2; lives >= 0; lives--) {
      pushOff(m, me);
      expect(runUntil(m, () => me.lives === lives, 20)).toBe(true);
    }
    run(m, DT);
    expect(me.status).toBe('out');
    expect(me.lives).toBe(0);
    expect(me.board.frozen).toBe(true);
    expect(me.outTime).toBeGreaterThan(0);
    expect(m.overlayFor(me).dead).toBe(true);
    expect(ends).toHaveLength(1);
    expect(ends[0].title).toBe(t('youLose'));
    expect(ends[0].detail).toBe(t('survived', { time: fmtTime(me.outTime) }));
    expect(ends[0].ranking).toHaveLength(1);
    run(m, 1);
    expect(ends).toHaveLength(1);
  });

  it('a tall tower never costs lives or pieces: only lost blocks do', () => {
    // limitHeight was the old limit-line option; it must have no effect anymore.
    const m = new Match({ mode: 'survival', seed: 4, limitHeight: 2 });
    const { toasts } = record(m);
    const me = m.local;
    const removed = [];
    const lost = [];
    me.board.on('removed', (p) => removed.push(p));
    me.board.on('lost', (p) => lost.push(p));
    runUntil(m, () => me.board.getTowerHeight() > 4, 90);
    run(m, 5);
    expect(me.board.getTowerHeight()).toBeGreaterThan(2);
    expect(removed).toHaveLength(0);
    expect(toasts.some((x) => x[0] === t('overLimit'))).toBe(false);
    expect(me.lives).toBe(Math.max(0, 3 - lost.length));
  });

  it('fall speed rises 10% every 30 s', () => {
    const m = new Match({ mode: 'survival', seed: 1 });
    const me = m.local;
    m.update(DT);
    expect(me.board.fallSpeed).toBeCloseTo(BASE_FALL_SPEED, 5);
    // A real solo tower may not survive 30 s, so jump the clock.
    m.elapsed = 29.99;
    m.update(DT);
    expect(me.board.fallSpeed).toBeCloseTo(BASE_FALL_SPEED * 1.1, 5);
    m.elapsed = 59.99;
    m.update(DT);
    expect(me.board.fallSpeed).toBeCloseTo(BASE_FALL_SPEED * 1.2, 5);
  });

  it('the last survivor wins when the remote rival is out', () => {
    const m = new Match({
      mode: 'survival',
      seed: 3,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'r1', name: 'Ana', type: 'remote' },
      ],
    });
    const { ends } = record(m);
    run(m, 1);
    expect(ends).toHaveLength(0);
    m.setRemoteState('r1', { status: 'out', height: 3, lives: 0 });
    expect(m.players[1].lives).toBe(0);
    m.update(DT);
    expect(ends).toHaveLength(1);
    expect(ends[0].title).toBe(t('youWin'));
    expect(ends[0].detail).toBe(t('winnerIs', { name: 'You' }));
    expect(ends[0].ranking[0]).toContain('You');
    expect(ends[0].ranking[1]).toContain('Ana');
    m.update(DT);
    expect(ends).toHaveLength(1);
  });
});

// ---- T9a: magic, bots, Auto Build, online hooks (S5.5, S5.6) ---------------

const LIGHT_IDS = ['petrify', 'ivy', 'towerPiece', 'extraLife', 'undo'];
const DARK_IDS = [
  'large', 'mystery', 'slowDown', 'fastBrick', 'iceBrick', 'autoRotate',
  'noRotate', 'bubble', 'ghosts', 'mist', 'grass', 'super', 'superDuper',
];
const spellName = (id) => t(`spell_${id}`);

function landings(board) {
  const list = [];
  board.on('landed', (p) => list.push(p));
  return list;
}

// Soft-drops the local player's pieces until `n` more have landed.
function landLocal(m, n, maxSeconds = 40) {
  const landed = landings(m.local.board);
  m.control('drop', true);
  const ok = runUntil(m, () => landed.length >= n, maxSeconds);
  m.control('drop', false);
  return ok;
}

function duo(extra = {}) {
  return new Match({
    mode: 'race',
    seed: 5,
    players: [
      { id: 'me', name: 'You', type: 'local' },
      { id: 'r1', name: 'Ana', type: 'remote' },
    ],
    ...extra,
  });
}

describe('magic opportunities (S5.5)', () => {
  it('every 7 landed pieces offers one light and one dark spell in multiplayer', () => {
    const m = duo();
    const { toasts } = record(m);
    expect(m.offerFor(m.local)).toBeNull();
    expect(landLocal(m, 6)).toBe(true);
    expect(m.offerFor(m.local)).toBeNull();
    expect(landLocal(m, 1)).toBe(true);
    const offer = m.offerFor(m.local);
    expect(offer).toHaveLength(2);
    expect(LIGHT_IDS).toContain(offer[0]);
    expect(DARK_IDS).toContain(offer[1]);
    expect(toasts).toContainEqual([t('magicReady'), 'good', 'me']);
  }, 30000);

  it('solo offers two distinct light spells and offers are seeded', () => {
    const a = new Match({ mode: 'race', seed: 11 });
    const b = new Match({ mode: 'race', seed: 11 });
    expect(landLocal(a, 7)).toBe(true);
    expect(landLocal(b, 7)).toBe(true);
    const offer = a.offerFor(a.local);
    expect(offer).toHaveLength(2);
    expect(LIGHT_IDS).toContain(offer[0]);
    expect(LIGHT_IDS).toContain(offer[1]);
    expect(offer[0]).not.toBe(offer[1]);
    expect(b.offerFor(b.local)).toEqual(offer);
  }, 30000);

  it('castMagic consumes the offer; light undo removes the own last placed piece', () => {
    const m = duo();
    const { toasts } = record(m);
    expect(landLocal(m, 7)).toBe(true);
    expect(m.offerFor(m.local)).not.toBeNull();
    const board = m.local.board;
    const last = board.lastPlaced;
    m.grantOffer(m.local, ['undo', 'mist']);
    m.castMagic(0);
    expect(m.offerFor(m.local)).toBeNull();
    expect(last.state).toBe('removed');
    expect(board.pieces).not.toContain(last);
    expect(toasts).toContainEqual([t('youCast', { spell: spellName('undo') }), 'good', 'me']);
    const count = board.pieces.length;
    m.castMagic(0); // nothing pending: no effect
    expect(board.pieces.length).toBe(count);
  }, 30000);

  it('a dark spell hits the highest rival still playing (local bot boards directly)', () => {
    const m = new Match({
      mode: 'race',
      seed: 6,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'b1', name: 'B1', type: 'bot', level: 'hard' },
        { id: 'b2', name: 'B2', type: 'bot', level: 'hard' },
      ],
    });
    const [, b1, b2] = m.players;
    // Wait for normal-size active pieces too: bots may have cast Large on each other.
    expect(runUntil(m, () => b1.board.active?.scale === 1 && b2.board.active?.scale === 1 &&
      Math.abs(b1.board.getTowerHeight() - b2.board.getTowerHeight()) > 0.5, 40)).toBe(true);
    const [hi, lo] = b1.board.getTowerHeight() > b2.board.getTowerHeight() ? [b1, b2] : [b2, b1];
    m.grantOffer(m.local, ['undo', 'large']);
    m.castMagic(1);
    expect(hi.board.active.scale).toBeCloseTo(1.6, 5);
    expect(lo.board.active.scale).toBe(1);
    expect(m.local.board.active?.scale ?? 1).toBe(1);
  }, 30000);

  it('a bot victimising the local player toasts spellCastOnYou and mist shows on own overlay', () => {
    const m = new Match({
      mode: 'race',
      seed: 3,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'b1', name: 'Robo', type: 'bot' },
      ],
    });
    const { toasts } = record(m);
    const bot = m.players[1];
    m.local.board.frozen = true; // the bot is ahead (or level): it attacks
    m.update(DT);
    m.grantOffer(bot, ['towerPiece', 'mist']);
    expect(m.offerFor(bot)).toEqual(['towerPiece', 'mist']);
    run(m, 0.9);
    expect(m.offerFor(bot)).not.toBeNull(); // waits at least 1 s
    expect(runUntil(m, () => !m.offerFor(bot), 2.2)).toBe(true);
    m.update(DT);
    expect(toasts).toContainEqual([t('spellCastOnYou', { name: 'Robo', spell: spellName('mist') }), 'bad', 'me']);
    expect(toasts).toContainEqual([t('youCast', { spell: spellName('mist') }), 'good', 'b1']);
    expect(m.overlayFor(m.local).mist).toBe(true);
    expect(m.overlayFor(bot).mist).toBe(false);
  }, 30000);

  it('the extra life heart gives +1 life capped at 3 (survival) and only toasts in race', () => {
    const m = new Match({ mode: 'survival', seed: 8 });
    const { toasts } = record(m);
    const me = m.local;
    const touchHeart = () => {
      const heart = me.board.extras.find((e) => e.kind === 'heart');
      expect(heart).toBeTruthy();
      runUntil(m, () => me.board.active, 5);
      const a = me.board.active;
      a.body.setPosition({ x: heart.body.getPosition().x, y: a.body.getPosition().y });
      m.control('drop', true);
      const ok = runUntil(m, () => !me.board.extras.includes(heart), 10);
      m.control('drop', false);
      return ok;
    };
    me.lives = 2;
    m.grantOffer(me, ['extraLife', 'undo']);
    m.castMagic(0);
    expect(touchHeart()).toBe(true);
    expect(me.lives).toBe(3);
    expect(toasts).toContainEqual([spellName('extraLife'), 'good', 'me']);
    m.grantOffer(me, ['extraLife', 'undo']);
    m.castMagic(0);
    expect(touchHeart()).toBe(true);
    expect(me.lives).toBe(3);

    const r = new Match({ mode: 'race', seed: 8 });
    const rt = record(r);
    r.grantOffer(r.local, ['extraLife', 'undo']);
    r.castMagic(0);
    const heart = r.local.board.extras.find((e) => e.kind === 'heart');
    runUntil(r, () => r.local.board.active, 5);
    const a = r.local.board.active;
    a.body.setPosition({ x: heart.body.getPosition().x, y: a.body.getPosition().y });
    expect(runUntil(r, () => !r.local.board.extras.includes(heart), 10)).toBe(true);
    expect(r.local.lives).toBeNull();
    expect(rt.toasts).toContainEqual([spellName('extraLife'), 'good', 'me']);
  }, 30000);
});

describe('bots (S5.6)', () => {
  it('bots land pieces, keep most of them and take their magic', () => {
    const m = new Match({
      mode: 'race',
      seed: 12,
      goalHeight: 50,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'b1', name: 'Robo', type: 'bot', level: 'hard' },
      ],
    });
    const { toasts } = record(m);
    const bot = m.players[1];
    expect(bot.board).toBeTruthy();
    const landed = landings(bot.board);
    const lost = [];
    bot.board.on('lost', (p) => lost.push(p));
    expect(runUntil(m, () => landed.length >= 8, 60)).toBe(true);
    expect(lost.length).toBeLessThan(landed.length / 2);
    expect(bot.board.placedOrder.length).toBeGreaterThan(landed.length / 2);
    // The 7th landing gave the bot an offer, which it uses within 3 s.
    expect(runUntil(m, () => toasts.some((x) => x[2] === 'b1' && x[0].startsWith(t('youCast', { spell: '' }).trim())), 4)).toBe(true);
    expect(m.offerFor(bot)).toBeNull();
  }, 60000);
});

describe('online hooks (L8)', () => {
  function online(extra = {}) {
    return new Match({
      mode: 'race',
      seed: 5,
      online: true,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'r1', name: 'Ana', type: 'remote' },
        { id: 'r2', name: 'Leo', type: 'remote' },
      ],
      ...extra,
    });
  }

  it('a dark spell on a remote target emits castRemote to the highest rival', () => {
    const m = online();
    const casts = [];
    m.on('castRemote', (...a) => casts.push(a));
    m.update(DT);
    m.setRemoteState('r1', { height: 3 });
    m.setRemoteState('r2', { height: 5 });
    m.grantOffer(m.local, ['undo', 'mist']);
    m.castMagic(1);
    expect(casts).toEqual([['r2', 'mist']]);
    m.setRemoteState('r2', { status: 'out' });
    m.grantOffer(m.local, ['undo', 'large']);
    m.castMagic(1);
    expect(casts.at(-1)).toEqual(['r1', 'large']);
    expect(m.local.board.active?.scale ?? 1).toBe(1);
  });

  it('applyIncomingSpell applies a dark spell to the local board', () => {
    const m = online();
    const { toasts } = record(m);
    runUntil(m, () => m.local.board.active, 5);
    m.applyIncomingSpell('large', 'Ana');
    expect(m.local.board.active.scale).toBeCloseTo(1.6, 5);
    expect(toasts).toContainEqual([t('spellCastOnYou', { name: 'Ana', spell: spellName('large') }), 'bad', 'me']);
    m.applyIncomingSpell('mist', 'Leo');
    m.update(DT);
    expect(m.overlayFor(m.local).mist).toBe(true);
  });

  it('overlay mist/grass come from the remote snapshot fx', () => {
    const m = online();
    m.setRemoteState('r1', { snap: { pieces: [], height: 1, fx: { mist: true, grass: [3, 4] } } });
    m.setRemoteState('r2', { snap: { pieces: [], height: 1 } });
    expect(m.overlayFor(m.players[1])).toMatchObject({ mist: true, grass: [3, 4] });
    expect(m.overlayFor(m.players[2])).toMatchObject({ mist: false, grass: [] });
  });

  it('localState is throttled to at most 10 per second', () => {
    const m = online();
    const states = [];
    const at = [];
    m.on('localState', (s) => (states.push(s), at.push(m.elapsed)));
    run(m, 3);
    expect(states.length).toBeLessThanOrEqual(Math.floor(m.elapsed * 10) + 1);
    expect(states.length).toBeGreaterThanOrEqual(25);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(0.1 - 1e-6);
    expect(states[0]).toMatchObject({ height: expect.any(Number), lives: null, status: 'playing' });
    expect(states.at(-1).snap.pieces).toBeInstanceOf(Array);
  });

  it('localResult fires once, no self end when online, finishOnline ends with names', () => {
    const m = online({ goalHeight: 2, seed: 4 });
    const { ends } = record(m);
    const results = [];
    m.on('localResult', (r) => results.push(r));
    expect(runUntil(m, () => m.local.status === 'finished', 90)).toBe(true);
    run(m, 1);
    expect(results).toEqual([{ status: 'finished', time: m.local.finishTime }]);
    expect(ends).toHaveLength(0);
    expect(m.over).toBe(false);
    m.finishOnline({ winnerId: 'r1', ranking: ['r1', 'me', 'r2'] });
    expect(ends).toHaveLength(1);
    expect(ends[0].title).toBe(t('youLose'));
    expect(ends[0].detail).toBe(t('winnerIs', { name: 'Ana' }));
    expect(ends[0].ranking.map((l) => l.split(' ')[1])).toEqual(['Ana', 'You', 'Leo']);
    m.finishOnline({ winnerId: 'me', ranking: ['me'] });
    expect(ends).toHaveLength(1);
  }, 30000);
});

// ---- T18: Puzzle mode (S23, L33) -----------------------------------------

describe('puzzle mode (S23)', () => {
  function counter(board) {
    const c = { landed: 0, lost: 0 };
    board.on('landed', () => c.landed++);
    board.on('lost', () => c.lost++);
    return c;
  }

  it('touching the limit ends the turn; the pieces that touched it vanish and do not count (S23.2, S28)', () => {
    const m = new Match({ mode: 'puzzle', seed: 4, limitHeight: 2 });
    const { toasts } = record(m);
    const me = m.local;
    expect(me.score).toBe(0);
    expect(m.overlayFor(me)).toMatchObject({ limitY: 2, limitLabel: t('limit'), dead: false });
    expect(m.overlayFor(me).goalY).toBeUndefined();
    const c = counter(me.board);
    const removed = [];
    const landedSet = new Set();
    me.board.on('landed', (p) => landedSet.add(p));
    me.board.on('removed', (p) => removed.push(p));
    m.control('drop', true);
    expect(runUntil(m, () => me.status === 'finished', 90)).toBe(true);
    // Placed pieces that vanished at the limit (the falling piece is not one of them).
    const touched = removed.filter((p) => landedSet.has(p));
    expect(touched.length).toBeGreaterThanOrEqual(1); // the piece(s) at the limit are gone
    for (const p of touched) expect(me.board.pieces).not.toContain(p);
    expect(me.board.getTowerHeight()).toBeLessThan(2); // nothing left touching the limit
    expect(me.board.platformTop).toBe(0); // vanishing is not a fall: no terrain raise
    expect(me.finalScore).toBe(c.landed - c.lost - touched.length);
    expect(me.score).toBe(me.finalScore);
    expect(me.finishTime).toBeCloseTo(m.elapsed, 5);
    expect(me.board.frozen).toBe(true);
    expect(me.board.active).toBeNull();
    expect(toasts.some((x) => x[2] === 'me' && x[0].includes(String(me.finalScore)))).toBe(true);
    let spawns = 0;
    me.board.on('spawn', () => spawns++);
    run(m, 2);
    expect(spawns).toBe(0);
    expect(me.score).toBe(me.finalScore);
  }, 60000);

  it('a lost piece raises the terrain 1 block smoothly; a piece lost before landing does not change the score (S23.3, S35)', () => {
    const m = new Match({ mode: 'puzzle', seed: 9 });
    const me = m.local;
    const b = me.board;
    expect(b.platformTop).toBe(0);
    expect(landLocal(m, 2)).toBe(true);
    expect(me.score).toBe(2);
    const piece = pushOff(m, me);
    expect(runUntil(m, () => piece.state === 'lost', 20)).toBe(true);
    expect(me.score).toBe(2); // the pushed piece never landed: still 2 on the tower (L49)
    run(m, 0.2);
    expect(b.platformTop).toBeGreaterThan(0.05);
    expect(b.platformTop).toBeLessThan(0.95);
    run(m, 1);
    expect(b.platformTop).toBeCloseTo(1, 3);
    expect(me.snapshot.platformTop).toBeCloseTo(1, 3);
    run(m, 1);
    expect(b.platformTop).toBeCloseTo(1, 3); // stops after one block
    expect(m.overlayFor(me).limitY).toBe(10); // the limit stays fixed in the world
    expect(me.status).toBe('playing');
    expect(me.lives).toBeNull();
  }, 30000);

  it('the match ends only when every player finished; the highest score wins (S23.4)', () => {
    const m = new Match({
      mode: 'puzzle',
      seed: 7,
      limitHeight: 3,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'b1', name: 'Robo', type: 'bot', level: 'hard' },
      ],
    });
    const { ends } = record(m);
    const [me, bot] = m.players;
    m.control('drop', true);
    expect(runUntil(m, () => me.status === 'finished' || bot.status === 'finished', 120)).toBe(true);
    m.update(DT);
    expect(m.over).toBe(false);
    expect(ends).toHaveLength(0);
    expect(runUntil(m, () => m.over, 180)).toBe(true);
    expect(me.status).toBe('finished');
    expect(bot.status).toBe('finished');
    expect(ends).toHaveLength(1);
    const order = [me, bot].sort((a, b) => b.finalScore - a.finalScore || a.finishTime - b.finishTime);
    expect(ends[0].title).toBe(order[0] === me ? t('youWin') : t('youLose'));
    expect(ends[0].detail).toBe(t('winnerIs', { name: order[0].name }));
    expect(ends[0].ranking).toEqual(order.map((p, i) => `${i + 1}. ${p.name} — ${t('pieces')} ${p.finalScore}`));
    run(m, 1);
    expect(ends).toHaveLength(1);
  }, 120000);

  it('Ivy is available from the start, only Ivy, and can be used once (S23.6, S30)', () => {
    const solo = new Match({ mode: 'puzzle', seed: 11, limitHeight: 40 });
    expect(solo.offerFor(solo.local)).toEqual(['ivy']); // no need to land 7 pieces
    expect(solo.castMagic(1)).toBe(false);
    expect(solo.offerFor(solo.local)).toEqual(['ivy']);
    runUntil(solo, () => solo.local.board.active, 5);
    expect(solo.castMagic(0)).toBe(true);
    expect(solo.local.board.active.mods.ivy).toBe(true);
    expect(solo.offerFor(solo.local)).toBeNull();
    expect(landLocal(solo, 14)).toBe(true); // two more "every 7" milestones
    expect(solo.offerFor(solo.local)).toBeNull(); // used once: never offered again
    expect(solo.castMagic(0)).toBe(false);

    const m = new Match({
      mode: 'puzzle',
      seed: 3,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'b1', name: 'B1', type: 'bot' },
      ],
    });
    expect(m.offerFor(m.players[1])).toEqual(['ivy']); // bots get it too
    expect(m.applyIncomingSpell('large', 'Ana')).toBe(false);
  }, 30000);

  it('bots play puzzle too: they take Ivy and finish at the limit (S23.7)', () => {
    const m = new Match({
      mode: 'puzzle',
      seed: 12,
      limitHeight: 8,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'b1', name: 'Robo', type: 'bot', level: 'hard' },
      ],
    });
    const { toasts, ends } = record(m);
    const bot = m.players[1];
    m.local.board.frozen = true; // the local player idles
    m.grantOffer(bot);
    expect(m.offerFor(bot)).toEqual(['ivy']);
    expect(runUntil(m, () => !m.offerFor(bot), 4)).toBe(true);
    expect(toasts).toContainEqual([t('youCast', { spell: spellName('ivy') }), 'good', 'b1']);
    expect(runUntil(m, () => bot.status === 'finished', 120)).toBe(true);
    expect(bot.finalScore).toBe(bot.score);
    expect(m.offerFor(bot)).toBeNull();
    expect(bot.board.frozen).toBe(true);
    expect(ends).toHaveLength(0); // the local player has not finished yet
  }, 120000);

  it('online puzzle: localResult carries the score and the server decides the end', () => {
    const m = new Match({
      mode: 'puzzle',
      seed: 4,
      limitHeight: 2,
      online: true,
      players: [
        { id: 'me', name: 'You', type: 'local' },
        { id: 'r1', name: 'Ana', type: 'remote' },
      ],
    });
    const { ends } = record(m);
    const results = [];
    m.on('localResult', (r) => results.push(r));
    m.control('drop', true);
    expect(runUntil(m, () => m.local.status === 'finished', 90)).toBe(true);
    m.setRemoteState('r1', { status: 'finished', height: 2 });
    run(m, 0.5);
    expect(results).toEqual([{ status: 'finished', time: m.local.finishTime, score: m.local.finalScore }]);
    expect(ends).toHaveLength(0);
    m.finishOnline({ winnerId: 'me', ranking: ['me', 'r1'] });
    expect(ends[0].title).toBe(t('youWin'));
    expect(ends[0].ranking[0]).toBe(`1. You — ${t('pieces')} ${m.local.finalScore}`);
  }, 60000);
});

describe('race and survival are unchanged by puzzle (PRESERVE)', () => {
  it('race/survival offers keep [light, dark] and results carry no score', () => {
    for (const mode of ['race', 'survival']) {
      const m = duo({ mode });
      m.update(DT);
      for (let i = 0; i < 10; i++) {
        const offer = m.grantOffer(m.local);
        expect(offer).toHaveLength(2);
        expect(LIGHT_IDS).toContain(offer[0]);
        expect(DARK_IDS).toContain(offer[1]);
      }
      expect(m.overlayFor(m.local).limitY).toBeUndefined();
      expect(m.local.board.platformTop).toBe(0);
    }
    const s = new Match({
      mode: 'survival', seed: 9, online: true,
      players: [{ id: 'me', name: 'You', type: 'local' }, { id: 'r1', name: 'Ana', type: 'remote' }],
    });
    const results = [];
    s.on('localResult', (r) => results.push(r));
    s.local.lives = 1;
    pushOff(s, s.local);
    expect(runUntil(s, () => s.local.status === 'out', 20)).toBe(true);
    run(s, 0.2);
    expect(results).toEqual([{ status: 'out', time: s.local.outTime }]);
    expect(s.local.board.platformTop).toBe(0); // a lost piece never raises the terrain outside puzzle
  }, 30000);
});

describe('race offers never include Extra Life (S25)', () => {
  it('many race offers (solo and multiplayer) never contain extraLife; survival still can', () => {
    for (const m of [new Match({ mode: 'race', seed: 21 }), duo({ seed: 22 })]) {
      m.update(DT);
      for (let i = 0; i < 300; i++) {
        const offer = m.grantOffer(m.local);
        expect(offer).toHaveLength(2);
        expect(offer).not.toContain('extraLife');
        expect(offer[0]).not.toBe(offer[1]);
      }
    }
    const s = new Match({ mode: 'survival', seed: 21 });
    s.update(DT);
    let seen = false;
    for (let i = 0; i < 300 && !seen; i++) seen = s.grantOffer(s.local).includes('extraLife');
    expect(seen).toBe(true);
  });
});

describe('Puzzle base scenarios (S32)', () => {
  const IDS = ['classic', 'narrow', 'step', 'valley', 'pillars'];

  it('the same seed gives the same scenario to every player and every client', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const m = new Match({
        mode: 'puzzle',
        seed,
        players: [
          { id: 'me', name: 'You', type: 'local' },
          { id: 'b1', name: 'B1', type: 'bot' },
          { id: 'b2', name: 'B2', type: 'bot' },
        ],
      });
      expect(IDS).toContain(m.scenario);
      for (const p of m.players) {
        expect(p.board.scenario).toBe(m.scenario);
        expect(p.board.snapshot().scenario).toBe(m.scenario);
      }
      const other = new Match({
        mode: 'puzzle',
        seed,
        online: true,
        players: [
          { id: 'r0', name: 'Ana', type: 'remote' },
          { id: 'me', name: 'You', type: 'local' },
        ],
      });
      expect(other.scenario).toBe(m.scenario);
      expect(other.local.board.scenario).toBe(m.scenario);
    }
  });

  it('different seeds cover all 5 scenarios', () => {
    const seen = new Set();
    for (let seed = 1; seed <= 60; seed++) seen.add(new Match({ mode: 'puzzle', seed }).scenario);
    expect([...seen].sort()).toEqual([...IDS].sort());
  });

  it('race and survival always play on the classic base (PRESERVE)', () => {
    for (const mode of ['race', 'survival']) {
      for (let seed = 1; seed <= 20; seed++) {
        const m = new Match({ mode, seed });
        expect(m.scenario).toBe('classic');
        expect(m.local.board.scenario).toBe('classic');
        expect(m.local.board.platformWidth).toBe(6);
      }
    }
  });

  it('puzzle toasts the scenario name once at the start; race does not', () => {
    const m = new Match({ mode: 'puzzle', seed: 5 });
    const { toasts } = record(m);
    run(m, 0.5);
    const name = t(`scenario_${m.scenario}`);
    expect(name).not.toBe(`scenario_${m.scenario}`);
    expect(toasts.filter((x) => x[0] === name)).toEqual([[name, 'good', 'me']]);
    const r = new Match({ mode: 'race', seed: 5 });
    const rec = record(r);
    run(r, 0.5);
    expect(rec.toasts.some((x) => IDS.some((id) => x[0] === t(`scenario_${id}`)))).toBe(false);
  });
});

describe('simultaneous losses and puzzle score (S34, S35)', () => {
  const placed = (b) => b.pieces.filter((p) => p.state === 'placed');

  it('survival: several pieces lost at once cost one life; after the grace window another loss costs again (S34)', () => {
    const m = new Match({ mode: 'survival', seed: 11 });
    const me = m.local;
    expect(landLocal(m, 3)).toBe(true);
    run(m, 1);
    const [a, b] = placed(me.board);
    me.board.removePiece(a, 'lost');
    me.board.removePiece(b, 'lost');
    run(m, 0.1);
    expect(me.lives).toBe(2);
    run(m, 1.6);
    me.board.removePiece(placed(me.board)[0], 'lost');
    run(m, 0.1);
    expect(me.lives).toBe(1);
  }, 30000);

  it('puzzle: several pieces lost at once raise the terrain once (S34)', () => {
    const m = new Match({ mode: 'puzzle', seed: 4, limitHeight: 40 });
    const me = m.local;
    expect(landLocal(m, 3)).toBe(true);
    run(m, 1);
    const [a, b] = placed(me.board);
    me.board.removePiece(a, 'lost');
    me.board.removePiece(b, 'lost');
    run(m, 1);
    expect(me.board.platformTop).toBeCloseTo(1, 5);
  }, 30000);

  it('puzzle score = pieces still on the tower; a piece lost before landing does not subtract (S35)', () => {
    const m = new Match({ mode: 'puzzle', seed: 4, limitHeight: 40 });
    const me = m.local;
    expect(landLocal(m, 2)).toBe(true);
    run(m, 1);
    expect(me.score).toBe(placed(me.board).length);
    const before = me.score;
    runUntil(m, () => me.board.active, 5);
    me.board.removePiece(me.board.active, 'lost'); // fell before landing
    run(m, 0.2);
    expect(me.score).toBe(before);
    me.board.removePiece(placed(me.board)[0], 'lost'); // a tower piece fell
    run(m, 0.2);
    expect(me.score).toBe(placed(me.board).length);
    expect(me.score).toBe(before - 1);
  }, 30000);
});

// ---- T24: puzzle limit-break animation (S40) and rival score online (S43) ----

describe('puzzle limit break animation (S40)', () => {
  // World centres of a piece's cells (what the break must start from).
  function worldCells(piece) {
    const pos = piece.body.getPosition();
    const a = piece.body.getAngle();
    const c = Math.cos(a);
    const s = Math.sin(a);
    const k = piece.scale || 1;
    return piece.cells.map(([cx, cy]) => [pos.x + (cx * k) * c - (cy * k) * s, pos.y + (cx * k) * s + (cy * k) * c]);
  }

  it('pieces removed at the limit break: overlay exposes their cells and colour, then the break expires', () => {
    const m = new Match({ mode: 'puzzle', seed: 4, limitHeight: 2 });
    const me = m.local;
    expect(m.overlayFor(me).breaks).toEqual([]);
    const removed = [];
    const landedSet = new Set();
    me.board.on('landed', (p) => landedSet.add(p));
    const orig = me.board.removePiece.bind(me.board);
    me.board.removePiece = (piece, reason) => {
      if (landedSet.has(piece) && piece.state === 'placed') {
        removed.push({ cells: worldCells(piece), color: piece.color, size: piece.scale || 1 });
      }
      return orig(piece, reason);
    };
    m.control('drop', true);
    expect(runUntil(m, () => me.status === 'finished', 90)).toBe(true);
    expect(removed.length).toBeGreaterThanOrEqual(1);
    const breaks = m.overlayFor(me).breaks;
    expect(breaks).toHaveLength(removed.length);
    breaks.forEach((b, i) => {
      expect(b.color).toBe(removed[i].color);
      expect(b.size).toBeCloseTo(removed[i].size, 6);
      expect(b.age).toBeGreaterThanOrEqual(0);
      expect(b.age).toBeLessThan(0.05);
      expect(b.duration).toBe(BREAK_DURATION);
      expect(b.cells).toHaveLength(removed[i].cells.length);
      b.cells.forEach(([x, y], j) => {
        expect(x).toBeCloseTo(removed[i].cells[j][0], 5);
        expect(y).toBeCloseTo(removed[i].cells[j][1], 5);
      });
    });
    expect(BREAK_DURATION).toBeGreaterThanOrEqual(0.6);
    expect(BREAK_DURATION).toBeLessThanOrEqual(1);
    // Solo: the match is already over, yet the animation keeps ageing.
    expect(m.over).toBe(true);
    run(m, BREAK_DURATION / 2);
    const mid = m.overlayFor(me).breaks;
    expect(mid).toHaveLength(removed.length);
    expect(mid[0].age).toBeGreaterThan(BREAK_DURATION / 2 - 0.05);
    run(m, BREAK_DURATION / 2 + 0.1);
    expect(m.overlayFor(me).breaks).toEqual([]);
  }, 60000);

  it('race and remote boards have no breaks', () => {
    const m = new Match({ mode: 'race', seed: 5 });
    run(m, 0.5);
    expect(m.overlayFor(m.local).breaks).toEqual([]);
    const o = new Match({
      mode: 'puzzle', seed: 4, online: true,
      players: [{ id: 'me', name: 'You', type: 'local' }, { id: 'r1', name: 'Ana', type: 'remote' }],
    });
    expect(o.overlayFor(o.players[1]).breaks).toEqual([]);
  });
});

describe('online puzzle rival score (S43)', () => {
  function duoOnline(mode = 'puzzle', extra = {}) {
    return new Match({
      mode, seed: 4, online: true,
      players: [{ id: 'me', name: 'You', type: 'local' }, { id: 'r1', name: 'Ana', type: 'remote' }],
      ...extra,
    });
  }

  it('puzzle localState carries the live score; race localState has none (PRESERVE)', () => {
    const m = duoOnline('puzzle', { limitHeight: 40 });
    const states = [];
    m.on('localState', (s) => states.push(s));
    expect(landLocal(m, 2)).toBe(true);
    run(m, 0.2);
    expect(states[0].score).toBe(0);
    expect(states.at(-1).score).toBe(m.local.score);
    expect(m.local.score).toBe(2);
    const r = duoOnline('race');
    const rs = [];
    r.on('localState', (s) => rs.push(s));
    run(r, 0.3);
    expect(rs.length).toBeGreaterThan(0);
    for (const s of rs) expect(s).not.toHaveProperty('score');
  }, 30000);

  it('setRemoteState stores the rival live score and keeps finalScore once finished', () => {
    const m = duoOnline();
    const r1 = m.players[1];
    expect(r1.score).toBe(0);
    m.setRemoteState('r1', { snap: { pieces: [], height: 1 }, height: 1, status: 'playing', score: 3 });
    expect(r1.score).toBe(3);
    expect(r1.finalScore).toBeNull();
    m.setRemoteState('r1', { height: 2, status: 'playing', score: 5 });
    expect(r1.score).toBe(5);
    m.setRemoteState('r1', { height: 2, status: 'finished', score: 4 });
    expect(r1.status).toBe('finished');
    expect(r1.score).toBe(4);
    expect(r1.finalScore).toBe(4);
    m.setRemoteState('r1', { height: 2 }); // a state without score keeps the last one
    expect(r1.score).toBe(4);
    expect(r1.finalScore).toBe(4);
  });

  it('the online end ranking shows the remote score', () => {
    const m = duoOnline();
    const { ends } = record(m);
    m.setRemoteState('r1', { height: 2, status: 'finished', score: 6 });
    m.finishOnline({ winnerId: 'r1', ranking: ['r1', 'me'] });
    expect(ends[0].ranking).toEqual([`1. Ana — ${t('pieces')} 6`, `2. You — ${t('pieces')} 0`]);
  });
});

describe('classic mode (S47)', () => {
  const FULL = Array.from({ length: 20 }, () => 'ZZZZ.ZZZZZ'); // no clears, spawn blocked
  const wellRows = (n) => Array.from({ length: n }, () => 'ZZZZZZZZZ.');
  const duo = (extra = {}) => new Match({
    mode: 'classic', seed: 5,
    players: [{ id: 'me', name: 'You', type: 'local' }, { id: 'b1', name: 'Bot 1', type: 'bot', level: 'easy' }],
    ...extra,
  });
  // A seed whose first piece is an I (same 7-bag as the boards).
  async function seedStartingWith(kind) {
    const { createBag, mulberry32 } = await import('../shared/rng.js');
    const { KINDS } = await import('../client/src/game/pieces.js');
    for (let s = 1; s < 500; s++) if (createBag(KINDS, mulberry32(s))() === kind) return s;
    throw new Error('no seed');
  }
  // The local player stands the first I up against the right wall over `rows`.
  function tetrisLocal(m, rows) {
    m.local.board.load(rows);
    run(m, DT);
    expect(m.local.board.active.kind).toBe('I');
    m.control('rotate');
    for (let i = 0; i < 6; i++) m.control('right');
    m.control('drop', true);
    const ok = runUntil(m, () => m.local.board.lines > 0, 5);
    m.control('drop', false);
    return ok;
  }

  it('plays on classic grid boards (bots too), never offers magic and keeps race on physics (PRESERVE)', () => {
    const m = duo();
    expect(m.timeLimit).toBeNull();
    expect(m.timeLeft()).toBeNull();
    for (const p of m.players) expect(p.board.classic).toBe(true);
    run(m, 40);
    for (const p of m.players) {
      expect(p.snapshot.classic).toBe(true);
      expect(m.offerFor(p)).toBeNull();
      expect(p.score).toBe(p.board.score);
    }
    expect(m.players[1].board.pieceCount).toBeGreaterThan(2); // the bot plays
    const o = m.overlayFor(m.local);
    expect(o.goalY).toBeUndefined();
    expect(o.limitY).toBeUndefined();
    expect(m.over).toBe(false);
    const race = new Match({ mode: 'race', seed: 5 });
    run(race, 0.1);
    expect(race.local.snapshot.classic).toBeUndefined();
  }, 30000);

  it('untimed: a topped-out player is done; the match ends when everyone topped out (S47.3)', () => {
    const m = duo();
    const { ends, toasts } = record(m);
    m.local.board.load(FULL);
    run(m, 0.2);
    expect(m.local.status).toBe('out');
    expect(m.local.finalScore).toBe(0);
    expect(m.overlayFor(m.local).dead).toBe(true);
    expect(toasts.some(([text, , id]) => id === 'me' && text.startsWith(t('toppedOut')))).toBe(true);
    run(m, 20);
    expect(m.over).toBe(false);
    expect(ends).toHaveLength(0);
    m.players[1].board.load(FULL);
    expect(runUntil(m, () => m.over, 10)).toBe(true);
    expect(m.players[1].status).toBe('out');
    expect(ends).toHaveLength(1);
    expect(ends[0].ranking).toHaveLength(2);
    for (const line of ends[0].ranking) expect(line).toContain(`${t('points')} 0`);
  });

  it('solo untimed ends when the player tops out', () => {
    const m = new Match({ mode: 'classic', seed: 2 });
    const { ends } = record(m);
    m.local.board.load(FULL);
    run(m, 0.2);
    expect(m.over).toBe(true);
    expect(ends).toHaveLength(1);
    // Solo: the result names the end reason and the points, not a win.
    expect(ends[0].title).toBe(t('toppedOut'));
    expect(ends[0].detail).toBe(`${t('points')} 0`);
    const timed = new Match({ mode: 'classic', seed: 2, timeLimit: 1 });
    const r = record(timed);
    run(timed, 1.1);
    expect(r.ends[0]).toMatchObject({ title: t('timeUp'), detail: `${t('points')} 0` });
  });

  it('timed: every player still playing is done when the time runs out; winner = most points (S47.3, S47.4)', async () => {
    const m = duo({ seed: await seedStartingWith('I'), timeLimit: 20 });
    const { ends } = record(m);
    expect(tetrisLocal(m, wellRows(4))).toBe(true);
    expect(m.local.score).toBe(1200);
    expect(m.timeLeft()).toBeGreaterThan(15);
    run(m, 10);
    expect(m.over).toBe(false);
    expect(runUntil(m, () => m.over, 15)).toBe(true);
    expect(m.elapsed).toBeGreaterThanOrEqual(20 - 1e-6);
    expect(m.elapsed).toBeLessThan(20 + 0.1);
    expect(m.timeLeft()).toBe(0);
    for (const p of m.players) {
      expect(p.status).toBe('finished');
      expect(p.board.frozen).toBe(true);
    }
    expect(m.local.finalScore).toBe(1200);
    expect(ends).toHaveLength(1);
    expect(ends[0].title).toBe(t('youWin'));
    expect(ends[0].ranking).toEqual([`1. You — ${t('points')} 1200`, `2. Bot 1 — ${t('points')} 0`]);
    run(m, 1);
    expect(ends).toHaveLength(1);
  }, 30000);

  it('timed: a topped-out player waits while the rival plays until the time is up', () => {
    const m = duo({ timeLimit: 6 });
    const { ends } = record(m);
    m.local.board.load(FULL);
    run(m, 3);
    expect(m.local.status).toBe('out');
    expect(m.over).toBe(false);
    expect(runUntil(m, () => m.over, 4)).toBe(true);
    expect(m.players[1].status).toBe('finished');
    expect(ends).toHaveLength(1);
  });

  it('timed: the match ends before the time when every player topped out', () => {
    const m = duo({ timeLimit: 300 });
    const { ends } = record(m);
    m.local.board.load(FULL);
    m.players[1].board.load(FULL);
    expect(runUntil(m, () => m.over, 5)).toBe(true);
    expect(m.elapsed).toBeLessThan(5);
    expect(m.players.map((p) => p.status)).toEqual(['out', 'out']);
    expect(ends).toHaveLength(1);
  });

  it('online: state and result carry the points, the end comes from the server', () => {
    const m = new Match({
      mode: 'classic', seed: 4, online: true, timeLimit: 120,
      players: [{ id: 'me', name: 'You', type: 'local' }, { id: 'r1', name: 'Ana', type: 'remote' }],
    });
    const { ends } = record(m);
    const states = [];
    const results = [];
    m.on('localState', (s) => states.push(s));
    m.on('localResult', (r) => results.push(r));
    run(m, 0.3);
    expect(states[0]).toMatchObject({ score: 0, lives: null, status: 'playing' });
    expect(states[0].snap.classic).toBe(true);
    m.local.board.load(FULL);
    run(m, 2);
    // (the piece locked over the loaded stack may clear lines: the points travel as they are)
    expect(m.local.finalScore).toBe(m.local.board.score);
    expect(results).toEqual([{ status: 'out', time: m.local.outTime, score: m.local.finalScore }]);
    expect(ends).toHaveLength(0);
    m.setRemoteState('r1', { snap: { classic: true, grid: [], height: 3 }, height: 3, status: 'finished', score: 340 });
    expect(m.players[1].finalScore).toBe(340);
    m.finishOnline({ winnerId: 'r1', ranking: ['r1', 'me'] });
    expect(ends[0].ranking).toEqual([`1. Ana — ${t('points')} 340`, `2. You — ${t('points')} ${m.local.finalScore}`]);
  });
});
