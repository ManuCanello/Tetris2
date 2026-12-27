import { describe, it, expect } from 'vitest';
import { Match, fmtTime } from '../client/src/game/match.js';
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

  it('a lost block only costs height in race and shows a lostBlock toast', () => {
    const m = new Match({ mode: 'race', seed: 9 });
    const { toasts } = record(m);
    const me = m.local;
    pushOff(m, me);
    expect(runUntil(m, () => toasts.length > 0, 20)).toBe(true);
    expect(toasts[0]).toEqual([t('lostBlock'), 'bad', 'me']);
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
  it('starts with 3 lives and shows the limit line', () => {
    const m = new Match({ mode: 'survival', seed: 1 });
    const me = m.local;
    expect(me.lives).toBe(3);
    expect(me.maxLives).toBe(3);
    expect(m.overlayFor(me)).toMatchObject({ limitY: 14, limitLabel: t('limit'), dead: false });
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

  it('staying above the limit for 2 s costs a life and removes the top piece', () => {
    const m = new Match({ mode: 'survival', seed: 4, limitHeight: 2 });
    const { toasts } = record(m);
    const me = m.local;
    const removed = [];
    me.board.on('removed', (p) => removed.push(p));
    let above = null;
    const hit = runUntil(m, () => {
      if (above == null && me.board.getTowerHeight() > 2) above = m.elapsed;
      return toasts.some((x) => x[0] === t('overLimit'));
    }, 90);
    expect(hit).toBe(true);
    // `above` is the end of the first frame over the limit, which already counts.
    expect(m.elapsed - above).toBeGreaterThanOrEqual(2 - DT - 1e-6);
    expect(toasts).toContainEqual([t('overLimit'), 'bad', 'me']);
    expect(me.lives).toBe(2);
    expect(removed).toHaveLength(1);
    expect(removed[0].state).toBe('removed');
    expect(me.board.pieces).not.toContain(removed[0]);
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
