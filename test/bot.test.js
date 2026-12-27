import { describe, it, expect } from 'vitest';
import { Vec2, Box } from 'planck';
import { Board, DT } from '../client/src/game/board.js';
import { planPlacement, Bot } from '../client/src/game/bot.js';
import { centeredCells, cellsOf } from '../client/src/game/pieces.js';

function spawned(opts) {
  const board = new Board(opts);
  board.step(DT);
  return board;
}

function staticBlock(board, x, y, hw, hh) {
  const body = board.world.createBody({ type: 'static', position: Vec2(x, y) });
  body.createFixture(Box(hw, hh), { friction: 0.9 });
  return body;
}

function forceKind(board, kind) {
  const a = board.active;
  a.kind = kind;
  board.reshapeActive({ cells: cellsOf(kind), color: kind });
  return a;
}

describe('planPlacement', () => {
  it('returns a target inside the platform and does not mutate the board', () => {
    const board = spawned({ seed: 4, platformWidth: 8 });
    const before = JSON.stringify(board.snapshot());
    const count = board.pieces.length;
    const active = board.active;
    const plan = planPlacement(board);
    expect(Math.abs(plan.x)).toBeLessThanOrEqual(board.platformWidth / 2);
    expect(Number.isInteger(plan.rotations)).toBe(true);
    expect(plan.rotations).toBeGreaterThanOrEqual(0);
    expect(plan.rotations).toBeLessThanOrEqual(3);
    expect(Number.isFinite(plan.score)).toBe(true);
    expect(JSON.stringify(board.snapshot())).toBe(before);
    expect(board.pieces.length).toBe(count);
    expect(board.active).toBe(active);
  });

  it('returns null without an active piece', () => {
    const board = new Board({ seed: 1 });
    expect(planPlacement(board)).toBeNull();
  });

  it('lands a flat O piece near the centre of an empty board', () => {
    const board = spawned({ seed: 2, platformWidth: 8 });
    const a = forceKind(board, 'O');
    expect(a.cells).toEqual(centeredCells(cellsOf('O')));
    const plan = planPlacement(board);
    expect(Math.abs(plan.x)).toBeLessThanOrEqual(0.5);
  });

  it('avoids stacking on a tall block and picks the lower side', () => {
    const board = spawned({ seed: 2, platformWidth: 8 });
    staticBlock(board, 2, 2, 2, 2); // covers x in [0, 4], 4 blocks tall
    forceKind(board, 'O');
    const plan = planPlacement(board);
    expect(plan.x).toBeLessThan(0);
    expect(plan.x).toBeGreaterThanOrEqual(-board.platformWidth / 2 + 1);
  });
});

describe('Bot', () => {
  it('respects the reaction delay before its first action', () => {
    const board = spawned({ seed: 6, platformWidth: 8 });
    staticBlock(board, 0, 0.5, 1, 0.5); // centre bump forces a move or rotation
    const bot = new Bot(board, { level: 'normal' });
    const body = board.active.body;
    const x0 = body.getPosition().x;
    const a0 = body.getAngle();
    for (let t = 0; t < 0.18 - DT; t += DT) bot.update(DT);
    expect(body.getPosition().x).toBe(x0);
    expect(body.getAngle()).toBe(a0);
    expect(board.softDrop).toBe(false);
    for (let t = 0; t < 1; t += DT) bot.update(DT);
    const acted =
      body.getPosition().x !== x0 || body.getAngle() !== a0 || board.softDrop === true;
    expect(acted).toBe(true);
  });

  it('a normal bot stacks 10 pieces on width 8 losing at most one', () => {
    const board = spawned({ seed: 4, platformWidth: 8 });
    const bot = new Bot(board, { level: 'normal', rand: () => 0.5 });
    let landed = 0;
    let lost = 0;
    board.on('landed', () => landed++);
    board.on('lost', () => lost++);
    for (let t = 0; t < 90 && landed < 10; t += DT) {
      bot.update(DT);
      board.step(DT);
    }
    board.frozen = true;
    for (let t = 0; t < 3; t += DT) {
      bot.update(DT);
      board.step(DT);
    }
    const height = board.getTowerHeight();
    console.log(`bot stats: landed=${landed} lost=${lost} height=${height.toFixed(2)}`);
    expect(landed).toBe(10);
    expect(lost).toBeLessThanOrEqual(1);
    expect(height).toBeGreaterThan(3);
  });

  it('stops acting when the board is frozen', () => {
    const board = spawned({ seed: 6, platformWidth: 8 });
    board.frozen = true;
    const bot = new Bot(board, { level: 'hard' });
    const body = board.active.body;
    board.removePiece(board.active);
    expect(() => {
      for (let t = 0; t < 1; t += DT) bot.update(DT);
    }).not.toThrow();
    expect(board.active).toBeNull();
    expect(board.softDrop).toBe(false);
    expect(body).toBeTruthy();
  });

  it('chooseMagic returns a valid index deterministically', () => {
    const board = spawned({ seed: 1 });
    const bot = new Bot(board, { level: 'normal', rand: () => 0.1 });
    expect(bot.chooseMagic(null)).toBe(-1);
    expect(bot.chooseMagic(['petrify'])).toBe(0);
    expect(bot.chooseMagic(['petrify', 'large'], { myHeight: 10, rivalHeight: 4 })).toBe(1);
    expect(bot.chooseMagic(['extraLife', 'large'], { lives: 1, myHeight: 10, rivalHeight: 4 })).toBe(0);
    const a = bot.chooseMagic(['ivy', 'mist']);
    expect([0, 1]).toContain(a);
    expect(bot.chooseMagic(['ivy', 'mist'])).toBe(a);
  });
});
