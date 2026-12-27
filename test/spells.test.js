import { describe, it, expect } from 'vitest';
import { Board, DT } from '../client/src/game/board.js';
import { MYSTERY_SHAPES } from '../client/src/game/pieces.js';
import { LIGHT, DARK, COMBOS, isDark, castSpell } from '../client/src/game/spells.js';

function runUntil(board, cond, maxSeconds = 20) {
  for (let t = 0; t < maxSeconds; t += DT) {
    board.step(DT);
    if (cond()) return true;
  }
  return false;
}

function run(board, seconds) {
  for (let t = 0; t < seconds; t += DT) board.step(DT);
}

// Board with an active piece ready to be controlled.
function withActive(seed = 1) {
  const board = new Board({ seed });
  runUntil(board, () => board.active);
  return board;
}

// Board whose first piece has landed; optionally frozen so nothing else spawns.
function withPlaced(seed = 1, { frozen = false, settle = 1 } = {}) {
  const board = withActive(seed);
  const first = board.active;
  runUntil(board, () => first.state === 'placed');
  if (frozen) board.frozen = true;
  run(board, settle);
  return { board, first };
}

function overlapsAnything(board, extra) {
  const pos = extra.body.getPosition();
  let hit = false;
  for (const p of board.pieces) {
    for (let f = p.body.getFixtureList(); f; f = f.getNext()) {
      const aabb = f.getAABB(0);
      if (
        aabb.upperBound.x > pos.x - extra.w / 2 + 0.05 &&
        aabb.lowerBound.x < pos.x + extra.w / 2 - 0.05 &&
        aabb.upperBound.y > pos.y - extra.h / 2 + 0.05 &&
        aabb.lowerBound.y < pos.y + extra.h / 2 - 0.05
      ) hit = true;
    }
  }
  return hit;
}

describe('spell catalogue', () => {
  it('exposes the exact spell ids and classifies dark spells and combos', () => {
    expect(LIGHT).toEqual(['petrify', 'ivy', 'towerPiece', 'autoBuild', 'extraLife', 'undo']);
    expect(DARK).toEqual([
      'large', 'mystery', 'slowDown', 'fastBrick', 'iceBrick', 'autoRotate',
      'noRotate', 'bubble', 'ghosts', 'mist', 'grass',
    ]);
    expect(COMBOS).toEqual(['super', 'superDuper']);
    for (const s of LIGHT) expect(isDark(s)).toBe(false);
    for (const s of [...DARK, ...COMBOS]) expect(isDark(s)).toBe(true);
  });

  it('returns false for an unknown spell', () => {
    const board = withActive();
    expect(castSpell(board, 'fireball')).toBe(false);
  });
});

describe('light spells', () => {
  it('petrify turns the active piece to stone and it stays static after landing', () => {
    const board = withActive();
    const a = board.active;
    expect(castSpell(board, 'petrify')).toBe(true);
    expect(a.mods.petrify).toBe(true);
    expect(a.color).toBe('stone');
    runUntil(board, () => a.state === 'placed');
    expect(a.body.getType()).toBe('static');
  });

  it('ivy marks the active piece', () => {
    const board = withActive();
    expect(castSpell(board, 'ivy')).toBe(true);
    expect(board.active.mods.ivy).toBe(true);
  });

  it('mod spells cast between pieces apply to the next spawned piece', () => {
    const { board } = withPlaced(1, { settle: 0 });
    expect(board.active).toBe(null);
    expect(castSpell(board, 'petrify')).toBe(true);
    runUntil(board, () => board.active);
    expect(board.active.mods.petrify).toBe(true);
    expect(board.active.color).toBe('stone');
  });

  it('towerPiece adds a static 3x1 stone platform beside the tower, 1-2 blocks below the top', () => {
    const { board } = withPlaced(2, { frozen: true });
    const top = board.getTowerHeight();
    expect(castSpell(board, 'towerPiece')).toBe(true);
    expect(board.extras).toHaveLength(1);
    const e = board.extras[0];
    expect(e.kind).toBe('platform');
    expect(e.w).toBe(3);
    expect(e.h).toBe(1);
    expect(e.body.getType()).toBe('static');
    const surface = e.body.getPosition().y + e.h / 2;
    expect(surface).toBeLessThanOrEqual(top - 1 + 1e-6);
    expect(surface).toBeGreaterThanOrEqual(top - 2 - 1e-6);
    expect(overlapsAnything(board, e)).toBe(false);
    const snap = board.snapshot();
    expect(snap.extras).toEqual([
      expect.objectContaining({ kind: 'platform', w: 3, h: 1 }),
    ]);
  });

  it('autoBuild queues 5 auto stone pieces', () => {
    const board = withActive();
    expect(castSpell(board, 'autoBuild')).toBe(true);
    expect(board.upcoming.auto).toBe(5);
  });

  it('extraLife adds a heart that calls onLife exactly once when a piece touches it, then disappears', () => {
    const board = withActive(3);
    let lives = 0;
    expect(castSpell(board, 'extraLife', { onLife: () => lives++ })).toBe(true);
    expect(board.extras).toHaveLength(1);
    const heart = board.extras[0];
    expect(heart.kind).toBe('heart');
    const hp = heart.body.getPosition();
    expect(hp.y).toBeGreaterThan(board.getTowerHeight());
    expect(board.snapshot().extras[0].kind).toBe('heart');
    run(board, 0.2);
    expect(lives).toBe(0);
    const a = board.active;
    a.body.setPosition({ x: hp.x, y: hp.y + 3 });
    expect(runUntil(board, () => lives > 0, 5)).toBe(true);
    run(board, 1);
    expect(lives).toBe(1);
    expect(board.extras).toHaveLength(0);
    expect(board.snapshot().extras).toHaveLength(0);
  });

  it('undo removes the last placed piece', () => {
    const { board, first } = withPlaced(1);
    expect(castSpell(board, 'undo')).toBe(true);
    expect(first.state).toBe('removed');
    expect(board.pieces).not.toContain(first);
    expect(board.lastPlaced).toBe(null);
    expect(board.getTowerHeight()).toBe(0);
  });

  it('undo returns false with nothing placed', () => {
    const board = withActive();
    expect(castSpell(board, 'undo')).toBe(false);
    expect(board.pieces).toHaveLength(1);
  });
});

describe('dark spells', () => {
  it('large scales the active piece to 1.6', () => {
    const board = withActive();
    const a = board.active;
    expect(castSpell(board, 'large')).toBe(true);
    expect(a.scale).toBe(1.6);
    expect(board.snapshot().pieces.find((p) => p.active).scale).toBe(1.6);
  });

  it('large and mystery return false with no active piece', () => {
    const board = new Board({ seed: 1 });
    expect(castSpell(board, 'large')).toBe(false);
    expect(castSpell(board, 'mystery')).toBe(false);
  });

  it('mystery reshapes the active piece into a MYSTERY_SHAPES shape chosen by ctx.rand', () => {
    const board = withActive();
    const a = board.active;
    expect(castSpell(board, 'mystery', { rand: () => 0 })).toBe(true);
    expect(a.cells).toHaveLength(MYSTERY_SHAPES[0].length);
    expect(a.color).toBe('X');
  });

  it('slowDown attaches a balloon to the active piece', () => {
    const board = withActive();
    expect(castSpell(board, 'slowDown')).toBe(true);
    expect(board.active.mods.balloon).toBe(true);
  });

  it('fastBrick queues 5 fast pieces', () => {
    const board = withActive();
    expect(castSpell(board, 'fastBrick')).toBe(true);
    expect(board.upcoming.fast).toBe(5);
  });

  it('iceBrick queues 4 ice pieces', () => {
    const board = withActive();
    expect(castSpell(board, 'iceBrick')).toBe(true);
    expect(board.upcoming.ice).toBe(4);
  });

  it('autoRotate and noRotate set their mods on the active piece', () => {
    const board = withActive();
    expect(castSpell(board, 'autoRotate')).toBe(true);
    expect(board.active.mods.autoRotate).toBe(true);
    expect(castSpell(board, 'noRotate')).toBe(true);
    expect(board.active.mods.noRotate).toBe(true);
    expect(board.rotate()).toBe(false);
  });

  it('bubble makes the last placed piece rise and float away when untouched', () => {
    const { board, first } = withPlaced(4, { frozen: true });
    const y0 = first.body.getPosition().y;
    expect(castSpell(board, 'bubble')).toBe(true);
    expect(first.state).toBe('bubble');
    run(board, 1);
    expect(first.body.getPosition().y).toBeGreaterThan(y0 + 0.5);
    expect(board.snapshot().pieces.find((p) => p.id === first.id).state).toBe('bubble');
    expect(runUntil(board, () => first.state === 'removed', 9)).toBe(true);
    expect(board.pieces).not.toContain(first);
  });

  it('bubble pops back to a placed piece when another piece hits it', () => {
    const { board, first } = withPlaced(4, { settle: 0.5 });
    runUntil(board, () => board.active);
    expect(castSpell(board, 'bubble')).toBe(true);
    run(board, 0.4);
    const bp = first.body.getPosition();
    board.active.body.setPosition({ x: bp.x, y: bp.y + 4 });
    expect(runUntil(board, () => first.state === 'placed', 5)).toBe(true);
    expect(first.body.getGravityScale()).toBe(1);
  });

  it('bubble returns false with nothing placed', () => {
    const board = withActive();
    expect(castSpell(board, 'bubble')).toBe(false);
  });

  it('ghosts lift the last placed piece and carry it off when untouched', () => {
    const { board, first } = withPlaced(5, { frozen: true });
    const y0 = first.body.getPosition().y;
    expect(castSpell(board, 'ghosts', { rand: () => 0.3 })).toBe(true);
    expect(first.mods.ghosted).toBe(true);
    run(board, 1);
    expect(first.body.getPosition().y).toBeGreaterThan(y0 + 0.3);
    expect(runUntil(board, () => first.state === 'removed', 8)).toBe(true);
  });

  it('ghosts release the piece when another piece touches it', () => {
    const { board, first } = withPlaced(5, { settle: 0.5 });
    runUntil(board, () => board.active);
    expect(castSpell(board, 'ghosts', { rand: () => 0.3 })).toBe(true);
    run(board, 0.4);
    const gp = first.body.getPosition();
    board.active.body.setPosition({ x: gp.x, y: gp.y + 4 });
    expect(runUntil(board, () => !first.mods.ghosted, 5)).toBe(true);
    expect(first.state).toBe('placed');
    expect(board.effects).toHaveLength(0);
  });

  it('mist covers the board for 12 seconds', () => {
    const board = withActive();
    const t0 = board.time;
    expect(castSpell(board, 'mist')).toBe(true);
    expect(board.fx.mistUntil).toBeCloseTo(t0 + 12, 5);
    expect(board.snapshot().fx.mist).toBe(true);
    board.frozen = true;
    run(board, 12.2);
    expect(board.snapshot().fx.mist).toBe(false);
  });

  it('grass covers the last placed piece and its neighbours for 15 seconds', () => {
    const { board, first } = withPlaced(6, { settle: 0.5 });
    const second = board.active || (runUntil(board, () => board.active), board.active);
    runUntil(board, () => second.state === 'placed');
    run(board, 0.5);
    expect(castSpell(board, 'grass')).toBe(true);
    const ids = board.fx.grass.ids;
    expect(ids).toContain(second.id);
    const d = first.body.getWorldCenter().clone().sub(second.body.getWorldCenter()).length();
    expect(ids.includes(first.id)).toBe(d <= 2.5);
    expect(board.fx.grass.until).toBeCloseTo(board.time + 15, 5);
    expect(board.snapshot().fx.grass).toEqual(ids);
  });

  it('grass returns false with nothing placed', () => {
    const board = withActive();
    expect(castSpell(board, 'grass')).toBe(false);
  });
});

describe('combos', () => {
  it('super = large + noRotate', () => {
    const board = withActive();
    const a = board.active;
    expect(castSpell(board, 'super')).toBe(true);
    expect(a.scale).toBe(1.6);
    expect(a.mods.noRotate).toBe(true);
  });

  it('superDuper = large + mystery + noRotate + fastBrick', () => {
    const board = withActive();
    const a = board.active;
    expect(castSpell(board, 'superDuper', { rand: () => 0 })).toBe(true);
    expect(a.scale).toBe(1.6);
    expect(a.cells).toHaveLength(MYSTERY_SHAPES[0].length);
    expect(a.mods.noRotate).toBe(true);
    expect(board.upcoming.fast).toBe(5);
  });
});
