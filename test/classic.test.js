import { describe, it, expect } from 'vitest';
import {
  ClassicBoard, COLS, ROWS, LINE_POINTS, fallInterval, DT, CLEAR_ANIM, CLEAR_DELAY, SPAWN_DELAY, preClearRow,
} from '../client/src/game/classic.js';
import { ClassicBot } from '../client/src/game/classicBot.js';
import { REACTION } from '../client/src/game/bot.js';
import { KINDS } from '../client/src/game/pieces.js';
import { createBag, mulberry32 } from '../shared/rng.js';

const always = (kind) => () => kind;
const run = (b, seconds) => { for (let s = 0; s < seconds - 1e-9; s += DT) b.step(DT); };
const cellsOf = (b) => b.snapshot().active.cells.map(([x, y]) => `${x},${y}`).sort();

// Rows (bottom-aligned) with column 9 empty.
const wellRows = (n) => Array.from({ length: n }, () => 'ZZZZZZZZZ.');

// Spawn an I, stand it up, slide it to the right wall and drop it.
function dropIRight(b) {
  run(b, DT);
  expect(b.active.kind).toBe('I');
  expect(b.rotate(1)).toBe(true);
  while (b.move(1));
  b.hardDrop();
}

describe('classic board basics (S47.1)', () => {
  it('is a 10x20 grid snapshot with the active piece, next piece, score, lines and level', () => {
    const b = new ClassicBoard({ seed: 3 });
    run(b, DT);
    const s = b.snapshot();
    expect(COLS).toBe(10);
    expect(ROWS).toBe(20);
    expect(s.classic).toBe(true);
    expect(s.grid).toHaveLength(20);
    for (const row of s.grid) expect(row).toMatch(/^\.{10}$/);
    expect(s.active.cells).toHaveLength(4);
    expect(KINDS).toContain(s.active.kind);
    expect(KINDS).toContain(s.nextKind);
    expect(s).toMatchObject({ score: 0, lines: 0, level: 0, height: 0 });
    expect(JSON.stringify(s).length).toBeLessThan(2000);
  });

  it('the same seed gives the same piece sequence as the shared 7-bag (online players match)', () => {
    const seq = (seed) => {
      const b = new ClassicBoard({ seed });
      const kinds = [];
      b.on('spawn', (p) => kinds.push(p.kind));
      for (let i = 0; i < 7; i++) { run(b, 0.3); b.hardDrop(); }
      run(b, 0.3);
      return kinds;
    };
    const draw = createBag(KINDS, mulberry32(77));
    const expected = Array.from({ length: 8 }, () => draw());
    expect(seq(77)).toEqual(expected);
    expect(seq(77)).toEqual(seq(77));
    expect(seq(78)).not.toEqual(expected);
  });

  it('moves inside the walls and pieces fall with gravity, faster as the level rises', () => {
    const b = new ClassicBoard({ draw: always('O') });
    run(b, DT);
    let moves = 0;
    while (b.move(-1)) moves++;
    expect(moves).toBe(4);
    expect(b.move(-1)).toBe(false);
    expect(Math.min(...b.snapshot().active.cells.map(([x]) => x))).toBe(0);
    const y0 = b.snapshot().active.cells[0][1];
    run(b, fallInterval(0) + 0.02);
    expect(b.snapshot().active.cells[0][1]).toBe(y0 - 1);
    expect(fallInterval(0)).toBeGreaterThan(fallInterval(5));
    expect(fallInterval(5)).toBeGreaterThan(fallInterval(10));
    expect(fallInterval(29)).toBeGreaterThan(0);
  });

  it('soft drop makes the piece fall much faster', () => {
    const b = new ClassicBoard({ draw: always('T') });
    run(b, DT);
    const y0 = b.snapshot().active.cells[0][1];
    b.setSoftDrop(true);
    run(b, 0.3);
    expect(y0 - b.snapshot().active.cells[0][1]).toBeGreaterThanOrEqual(5);
  });

  it('rotates four times back to the start and kicks off the wall', () => {
    const b = new ClassicBoard({ draw: always('T') });
    run(b, DT);
    const start = cellsOf(b);
    for (let i = 0; i < 4; i++) expect(b.rotate(1)).toBe(true);
    expect(cellsOf(b)).toEqual(start);
    expect(b.rotate(-1)).toBe(true);
    expect(cellsOf(b)).not.toEqual(start);

    const i = new ClassicBoard({ draw: always('I') });
    run(i, DT);
    expect(i.rotate(1)).toBe(true); // vertical
    while (i.move(-1));
    expect(Math.min(...i.snapshot().active.cells.map(([x]) => x))).toBe(0);
    expect(i.rotate(1)).toBe(true); // horizontal again: needs a kick away from the wall
    const xs = i.snapshot().active.cells.map(([x]) => x);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(COLS);
    expect(new Set(i.snapshot().active.cells.map(([, y]) => y)).size).toBe(1);
  });

  it('a rotation with no room is refused and leaves the piece unchanged', () => {
    const b = new ClassicBoard({ draw: always('I') });
    // Everything filled below the top row except a 1-wide shaft (column 5).
    b.load(Array.from({ length: 19 }, () => 'ZZZZZ.ZZZZ'));
    run(b, DT);
    expect(b.rotate(1)).toBe(true); // vertical, inside the shaft
    expect(new Set(b.snapshot().active.cells.map(([x]) => x))).toEqual(new Set([5]));
    run(b, fallInterval(0) * 2 + 0.05); // two rows down the shaft
    expect(b.active).not.toBeNull();
    const before = cellsOf(b);
    expect(b.rotate(1)).toBe(false);
    expect(cellsOf(b)).toEqual(before);
  });
});

describe('NES scoring (S47.2)', () => {
  it('1/2/3/4 lines score 40/100/300/1200 at level 0', () => {
    expect(LINE_POINTS).toEqual([0, 40, 100, 300, 1200]);
    for (const [n, pts] of [[1, 40], [2, 100], [3, 300], [4, 1200]]) {
      const b = new ClassicBoard({ draw: always('I') });
      const cleared = [];
      b.on('lines', (k) => cleared.push(k));
      b.load(wellRows(n));
      dropIRight(b);
      expect(b.score).toBe(pts);
      expect(b.lines).toBe(n);
      expect(cleared).toEqual([n]);
      expect(b.snapshot()).toMatchObject({ score: pts, lines: n, level: 0, height: 4 - n });
    }
  });

  it('the level rises every 10 lines and multiplies the points by (level + 1)', () => {
    const b = new ClassicBoard({ draw: always('I') });
    b.load(wellRows(4));
    dropIRight(b);
    run(b, 0.3);
    b.load(wellRows(4));
    dropIRight(b);
    expect(b.lines).toBe(8);
    expect(b.level).toBe(0);
    run(b, 0.3);
    b.load(wellRows(2));
    dropIRight(b); // 2 lines scored at level 0, then level 1
    expect(b.score).toBe(1200 + 1200 + 100);
    expect(b.lines).toBe(10);
    expect(b.level).toBe(1);
    run(b, 0.3);
    b.load(wellRows(4));
    dropIRight(b);
    expect(b.score).toBe(2500 + 1200 * 2);
    expect(b.lines).toBe(14);
    expect(b.level).toBe(1);
  });

  it('a lock without full rows scores nothing and emits landed', () => {
    const b = new ClassicBoard({ draw: always('O') });
    const events = [];
    b.on('landed', () => events.push('landed'));
    b.on('lines', () => events.push('lines'));
    run(b, DT);
    b.hardDrop();
    expect(events).toEqual(['landed']);
    expect(b.score).toBe(0);
    expect(b.getTowerHeight()).toBe(2);
  });
});

describe('top out (S47.3)', () => {
  it('a spawn that collides tops out: event once, frozen, no active piece', () => {
    const b = new ClassicBoard({ draw: always('O') });
    const tops = [];
    b.on('topout', () => tops.push(b.snapshot()));
    for (let i = 0; i < 12; i++) { run(b, 0.3); if (b.active) b.hardDrop(); }
    run(b, 1);
    expect(tops).toHaveLength(1);
    expect(b.toppedOut).toBe(true);
    expect(b.frozen).toBe(true);
    expect(b.active).toBeNull();
    expect(b.snapshot().toppedOut).toBe(true);
    expect(b.getTowerHeight()).toBe(20);
  });

  it('a frozen board neither falls nor spawns', () => {
    const b = new ClassicBoard({ draw: always('T') });
    run(b, DT);
    b.frozen = true;
    const before = cellsOf(b);
    run(b, 3);
    expect(cellsOf(b)).toEqual(before);
    expect(b.move(1)).toBe(false);
    expect(b.rotate(1)).toBe(false);
  });
});

describe('classic bot', () => {
  it('uses the physics bot reaction delays per level', () => {
    for (const level of ['easy', 'normal', 'hard']) {
      expect(new ClassicBot(new ClassicBoard({ seed: 1 }), { level }).delay).toBe(REACTION[level]);
    }
  });

  it('clears lines and survives a minute', () => {
    for (const seed of [1, 2]) {
      const b = new ClassicBoard({ seed });
      const bot = new ClassicBot(b, { level: 'hard', rand: mulberry32(seed) });
      for (let s = 0; s < 60; s += DT) { bot.update(DT); b.step(DT); }
      expect(b.lines).toBeGreaterThan(3);
      expect(b.score).toBeGreaterThan(0);
      expect(b.toppedOut).toBe(false);
    }
  });
});

describe('line-clear animation state (S50)', () => {
  it('a clear is exposed in the snapshot with its rows (y-up), their cells and an age', () => {
    const b = new ClassicBoard({ draw: always('I') });
    expect(b.snapshot().clears).toEqual([]);
    b.load(['JJJJJJJJJ.', 'ZZZZZZZZZ.']);
    dropIRight(b);
    const [c, ...rest] = b.snapshot().clears;
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ rows: [0, 1], cells: ['JJJJJJJJJI', 'ZZZZZZZZZI'], age: 0, duration: CLEAR_ANIM });
    expect(b.score).toBe(100); // scoring unchanged
    expect(b.snapshot().grid[0]).toBe('.........I'); // collapse already applied
  });

  it('the clear ages with the simulation, also on a frozen board, and then disappears', () => {
    const b = new ClassicBoard({ draw: always('I') });
    b.load(wellRows(1));
    dropIRight(b);
    run(b, 0.2);
    expect(b.snapshot().clears[0].age).toBeCloseTo(0.2, 2);
    b.frozen = true;
    run(b, CLEAR_ANIM);
    expect(b.snapshot().clears).toEqual([]);
  });

  it('a lock with cleared lines waits CLEAR_DELAY more before the next spawn; a plain lock does not', () => {
    const b = new ClassicBoard({ draw: always('I') });
    b.load(wellRows(1));
    dropIRight(b);
    run(b, SPAWN_DELAY + 2 * DT);
    expect(b.active).toBeNull();
    run(b, CLEAR_DELAY);
    expect(b.active).not.toBeNull();

    const p = new ClassicBoard({ draw: always('O') });
    run(p, DT);
    p.hardDrop();
    run(p, SPAWN_DELAY + 2 * DT);
    expect(p.active).not.toBeNull();
    expect(p.snapshot().clears).toEqual([]);
  });

  it('preClearRow maps a row after the collapse back to its row before it', () => {
    expect(preClearRow(0, [0, 1])).toBe(2);
    expect(preClearRow(2, [3])).toBe(2);
    expect(preClearRow(3, [3])).toBe(4);
    expect(preClearRow(1, [1, 3])).toBe(2);
    expect(preClearRow(2, [1, 3])).toBe(4);
    expect(preClearRow(5, [])).toBe(5);
  });
});
