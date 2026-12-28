import { describe, it, expect } from 'vitest';
import { mulberry32, createBag } from '../shared/rng.js';
import { KINDS, SHAPES } from '../client/src/game/pieces.js';
import { Board, DT } from '../client/src/game/board.js';
import * as boardModule from '../client/src/game/board.js';

function runUntil(board, cond, maxSeconds = 20) {
  for (let t = 0; t < maxSeconds; t += DT) {
    board.step(DT);
    if (cond()) return true;
  }
  return false;
}

function settle(board, seconds = 2) {
  for (let t = 0; t < seconds; t += DT) board.step(DT);
}

describe('pieces and rng', () => {
  it('defines the seven classic tetrominoes with four distinct cells each', () => {
    expect(KINDS).toEqual(['I', 'O', 'T', 'L', 'J', 'S', 'Z']);
    for (const k of KINDS) {
      const keys = new Set(SHAPES[k].map((c) => c.join(',')));
      expect(keys.size).toBe(4);
    }
  });

  it('7-bag is deterministic per seed and every bag holds each kind once', () => {
    const a = createBag(KINDS, mulberry32(42));
    const b = createBag(KINDS, mulberry32(42));
    const seqA = Array.from({ length: 21 }, a);
    const seqB = Array.from({ length: 21 }, b);
    expect(seqA).toEqual(seqB);
    for (let i = 0; i < 21; i += 7) {
      expect(seqA.slice(i, i + 7).sort()).toEqual([...KINDS].sort());
    }
  });
});

describe('board physics core', () => {
  it('spawns an active piece above the platform with a preview of the next one', () => {
    const board = new Board({ seed: 1 });
    board.step(DT);
    expect(board.active).toBeTruthy();
    expect(KINDS).toContain(board.active.kind);
    expect(KINDS).toContain(board.nextKind);
    expect(board.active.body.getPosition().y).toBeGreaterThan(4);
  });

  it('the active piece falls at a controlled speed, lands, becomes placed and the next piece spawns', () => {
    const board = new Board({ seed: 3 });
    board.step(DT);
    const first = board.active;
    const landed = [];
    board.on('landed', (p) => landed.push(p));
    expect(runUntil(board, () => landed.length === 1)).toBe(true);
    expect(landed[0]).toBe(first);
    expect(first.state).toBe('placed');
    expect(runUntil(board, () => board.active && board.active !== first, 2)).toBe(true);
    settle(board);
    expect(board.getTowerHeight()).toBeGreaterThan(0.9);
    expect(board.getTowerHeight()).toBeLessThan(4.1);
  });

  it('moves horizontally in half-block steps and rotates by 90 degrees', () => {
    const board = new Board({ seed: 5 });
    board.step(DT);
    const body = board.active.body;
    const x0 = body.getPosition().x;
    expect(board.move(-1)).toBe(true);
    expect(body.getPosition().x).toBeCloseTo(x0 - 0.5, 5);
    expect(board.move(1)).toBe(true);
    expect(body.getPosition().x).toBeCloseTo(x0, 5);
    const a0 = body.getAngle();
    expect(board.rotate()).toBe(true);
    expect(body.getAngle()).toBeCloseTo(a0 + Math.PI / 2, 5);
  });

  it('refuses rotation when the piece is chained (noRotate)', () => {
    const board = new Board({ seed: 5 });
    board.step(DT);
    board.active.mods.noRotate = true;
    const a0 = board.active.body.getAngle();
    expect(board.rotate()).toBe(false);
    expect(board.active.body.getAngle()).toBe(a0);
  });

  it('blocks horizontal moves into an existing block', () => {
    const board = new Board({ seed: 7 });
    board.step(DT);
    // Drop the first piece, then park the next one right beside it at the same height.
    const first = board.active;
    runUntil(board, () => first.state === 'placed');
    settle(board);
    const second = board.active;
    const top = board.getTowerHeight();
    const fp = first.body.getPosition();
    second.body.setPosition({ x: fp.x + 6, y: fp.y });
    let moves = 0;
    while (moves < 30 && board.move(-1)) moves++;
    expect(moves).toBeLessThan(30);
    expect(second.state).toBe('active');
    expect(top).toBeGreaterThan(0);
  });

  it('a piece dropped beside the platform is lost and removed', () => {
    const board = new Board({ seed: 9, platformWidth: 6 });
    board.step(DT);
    const lost = [];
    board.on('lost', (p) => lost.push(p));
    const piece = board.active;
    piece.body.setPosition({ x: 12, y: piece.body.getPosition().y });
    expect(runUntil(board, () => lost.length === 1, 30)).toBe(true);
    expect(lost[0]).toBe(piece);
    expect(piece.state).toBe('lost');
    expect(board.pieces).not.toContain(piece);
  });

  it('stacks pieces into a tower whose height grows', () => {
    const board = new Board({ seed: 11, platformWidth: 8 });
    board.step(DT);
    let placed = 0;
    board.on('landed', () => placed++);
    runUntil(board, () => placed >= 6, 60);
    settle(board, 3);
    expect(board.getTowerHeight()).toBeGreaterThan(2);
  });
});

describe('hitboxes (S11)', () => {
  const COLUMN = [[0, 0], [0, 1]];

  function columnAt(board, x, y) {
    board.step(DT);
    board.reshapeActive({ cells: COLUMN, color: 'I' });
    const p = board.active;
    p.body.setPosition({ x, y });
    return p;
  }

  it('a side contact with a block releases the falling piece (S33)', () => {
    const board = new Board({ seed: 2, platformWidth: 8 });
    const p = columnAt(board, 0.47, 9); // placed first: the spawn point would overlap the wall
    // Wall from y=0 to y=14 (taller than the piece) whose right face is at x = 0: the
    // column's left side grazes it, a pure side contact.
    board.addPlatformExtra(-0.5, 7, 1, 14);
    let releasedAt = null;
    board.on('landed', (piece) => { if (piece === p) releasedAt = piece.body.getPosition().y; });
    expect(runUntil(board, () => releasedAt != null, 15)).toBe(true);
    // Released at once by the side contact, high up (not after sliding down to the floor at y~1).
    expect(releasedAt).toBeGreaterThan(7);
  });

  it('a piece fits into a slot slightly narrower than one block', () => {
    const board = new Board({ seed: 3, platformWidth: 8 });
    // Two walls leaving a 0.97-wide gap centred at x = 0.
    board.addPlatformExtra(-1.485, 1.5, 2, 3);
    board.addPlatformExtra(1.485, 1.5, 2, 3);
    const p = columnAt(board, 0, 8);
    expect(runUntil(board, () => p.state === 'placed', 15)).toBe(true);
    settle(board, 1);
    expect(p.body.getPosition().y).toBeLessThan(1.3); // reached the floor of the slot
  });

  it('can move sideways next to a slightly misaligned neighbour', () => {
    const board = new Board({ seed: 4, platformWidth: 8 });
    // Column at x = 0 spans -0.5..0.5; neighbour face at x = -0.44 intrudes 0.06 into it.
    board.addPlatformExtra(-1.44, 3, 2, 6);
    const p = columnAt(board, 1, 4);
    expect(board.move(-1)).toBe(true); // to x = 0.5
    expect(board.move(-1)).toBe(true); // to x = 0: overlaps the neighbour by 0.06 only
  });
});

describe('no overlapping pieces (S18)', () => {
  // Deepest penetration test: shrink every cell by `margin` and check it against
  // the real fixtures of every other piece.
  async function overlaps(board, margin) {
    const { Box, Vec2, testOverlap } = await import('planck');
    const { BLOCK_SKIN } = await import('../client/src/game/board.js');
    const hits = [];
    // Resting pieces only: the falling piece can dig in for the single physics
    // step of an impact, and the engine separates it on the next one (measured
    // in L52), so it is not "left" overlapping.
    const live = board.pieces.filter((p) => p.state === 'placed');
    for (const a of live) {
      const xa = a.body.getTransform();
      const half = 0.5 * a.scale - BLOCK_SKIN - margin;
      for (const [cx, cy] of a.cells) {
        const shape = Box(half, half, Vec2(cx * a.scale, cy * a.scale), 0);
        for (const b of live) {
          if (b === a) continue;
          for (let f = b.body.getFixtureList(); f; f = f.getNext()) {
            if (testOverlap(shape, 0, f.getShape(), 0, xa, b.body.getTransform())) hits.push([a.id, b.id]);
          }
        }
      }
    }
    return hits;
  }

  it('random moves and rotations never leave pieces visibly overlapping', async () => {
    for (const seed of [1, 2, 3]) {
      const board = new Board({ seed, platformWidth: 8 });
      let r = seed * 9301;
      const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
      let worst = [];
      for (let t = 0, i = 0; t < 60; t += DT, i++) {
        if (i % 12 === 0 && board.active) {
          const k = rnd();
          if (k < 0.35) board.move(-1);
          else if (k < 0.7) board.move(1);
          else board.rotate(k < 0.85 ? 1 : -1);
        }
        board.step(DT);
        if (i % 30 === 0) {
          const hits = await overlaps(board, 0.04);
          if (hits.length > worst.length) worst = hits;
        }
      }
      expect({ seed, worst }).toEqual({ seed, worst: [] });
    }
  }, 60000);

  it('raising the terrain (Puzzle) lifts placed pieces on top without overlap or penetration', async () => {
    const board = new Board({ seed: 2, platformWidth: 8 });
    expect(board.platformTop).toBe(0);
    expect(board.snapshot().platformTop).toBe(0);
    board.step(DT);
    let placed = 0;
    board.on('landed', () => placed++);
    const lost = [];
    board.on('lost', (p) => lost.push(p));
    runUntil(board, () => placed >= 3, 60);
    board.frozen = true;
    if (board.active) board.removePiece(board.active, 'removed');
    settle(board, 2);
    const before = board.placedOrder.map((p) => p.body.getPosition().y);
    const h0 = board.getTowerHeight();
    expect(board.placedOrder.length).toBeGreaterThan(0);
    lost.length = 0; // only pieces lost because of the raise count
    board.raisePlatform(1);
    settle(board, 0.2);
    expect(board.platformTop).toBeGreaterThan(0.05);
    expect(board.platformTop).toBeLessThan(0.95);
    settle(board, 2);
    expect(board.platformTop).toBeCloseTo(1, 3);
    expect(board.snapshot().platformTop).toBeCloseTo(1, 3);
    expect(lost).toHaveLength(0);
    expect(board.getTowerHeight()).toBeGreaterThan(h0 + 0.8);
    board.placedOrder.forEach((p, i) => expect(p.body.getPosition().y).toBeGreaterThan(before[i] + 0.8));
    const { AABB } = await import('planck');
    const aabb = new AABB();
    for (const p of board.placedOrder) {
      for (let f = p.body.getFixtureList(); f; f = f.getNext()) {
        f.getShape().computeAABB(aabb, p.body.getTransform(), 0);
        if (Math.abs(aabb.lowerBound.x + aabb.upperBound.x) / 2 < 4) {
          expect(aabb.lowerBound.y).toBeGreaterThan(board.platformTop - 0.06);
        }
      }
    }
    expect(await overlaps(board, 0.04)).toEqual([]);
    // An empty board grows from the raised terrain (spawn and camera follow it).
    const empty = new Board({ seed: 1 });
    empty.raisePlatform(1);
    settle(empty, 1);
    expect(empty.getTowerHeight()).toBeCloseTo(1, 3);
  }, 30000);
});

describe('Ivy glue (S27)', () => {
  const COL = [[0, 0], [0, 1]];
  const weldedTo = (a, b) => {
    for (let je = a.body.getJointList(); je; je = je.next) if (je.other === b.body) return true;
    return false;
  };
  function dropColumn(board, x, mods = {}) {
    for (let i = 0; i < 200 && !board.active; i++) board.step(DT);
    const p = board.active;
    board.reshapeActive({ cells: COL, color: 'I' });
    Object.assign(p.mods, mods);
    p.body.setPosition({ x, y: p.body.getPosition().y });
    for (let i = 0; i < 60 * 10 && p.state === 'active'; i++) board.step(DT);
    return p;
  }

  it('glues to a block it comes into contact with while settling, and both stay dynamic', () => {
    const board = new Board({ seed: 4, platformWidth: 10 });
    const a = dropColumn(board, -2);
    for (let i = 0; i < 60; i++) board.step(DT);
    const ivy = dropColumn(board, 0, { ivy: true }); // not touching `a` when it lands
    expect(weldedTo(ivy, a)).toBe(false);
    a.body.setLinearVelocity({ x: 4, y: 0 }); // `a` slides into the Ivy piece right after
    for (let i = 0; i < 40; i++) board.step(DT);
    expect(weldedTo(ivy, a)).toBe(true);
    // The glued block wears the ivy skin too (S37), in the snapshot the renderer uses.
    expect(a.mods.ivyGlued).toBe(true);
    expect(board.snapshot().pieces.find((x) => x.id === a.id).mods.ivyGlued).toBe(true);
    expect(ivy.body.getType()).toBe('dynamic');
    expect(a.body.getType()).toBe('dynamic');
  });

  it('stops gluing once the Ivy window is over (normal physics afterwards)', () => {
    const board = new Board({ seed: 4, platformWidth: 10 });
    const ivy = dropColumn(board, 0, { ivy: true });
    for (let i = 0; i < 60 * 3; i++) board.step(DT); // window elapsed
    const late = dropColumn(board, 0); // lands on top of the Ivy piece
    for (let i = 0; i < 30; i++) board.step(DT);
    expect(weldedTo(ivy, late)).toBe(false);
  });

  const skinIn = (board, p) => board.snapshot().pieces.find((x) => x.id === p.id).mods.ivyGlued;

  it('a piece that lands on the Ivy piece after the window is not glued and keeps its normal skin (S41, L58)', () => {
    const board = new Board({ seed: 4, platformWidth: 10 });
    const ivy = dropColumn(board, 0, { ivy: true });
    for (let i = 0; i < 60 * 3; i++) board.step(DT); // window elapsed
    const late = dropColumn(board, 0); // touches the Ivy piece from above
    for (let i = 0; i < 30; i++) board.step(DT);
    expect(late.state).toBe('placed');
    expect(skinIn(board, late)).toBeFalsy();
    // Physics unchanged (S27, L38): no weld after the window, still dynamic.
    expect(weldedTo(ivy, late)).toBe(false);
    expect(late.body.getType()).toBe('dynamic');
  });

  it('a static (petrified) piece the Ivy piece lands on is not glued and keeps its normal skin (S41, L58)', () => {
    const board = new Board({ seed: 4, platformWidth: 10 });
    const stone = dropColumn(board, 0, { petrify: true });
    expect(stone.body.getType()).toBe('static');
    const ivy = dropColumn(board, 0, { ivy: true }); // lands on top of the stone
    for (let i = 0; i < 10; i++) board.step(DT);
    expect(ivy.state).toBe('placed');
    expect(skinIn(board, stone)).toBeFalsy();
    expect(stone.body.getType()).toBe('static'); // still anchored, no weld to static
    expect(weldedTo(ivy, stone)).toBe(false);
  });

  it('a falling Ivy piece pushed against a block from the side glues it and passes the skin (S33, S36, S41)', () => {
    const board = new Board({ seed: 4, platformWidth: 10 });
    const a = dropColumn(board, -1);
    for (let i = 0; i < 60; i++) board.step(DT);
    for (let i = 0; i < 200 && !board.active; i++) board.step(DT);
    const ivy = board.active;
    board.reshapeActive({ cells: COL, color: 'I' });
    ivy.mods.ivy = true;
    // Beside `a`, low enough to overlap it vertically, then pushed into it.
    ivy.body.setPosition({ x: 0.5, y: a.body.getPosition().y + 0.5 });
    board.move(-1); // half-step fits: now aligned beside `a` (skin gap)
    board.move(-1); // blocked: slides until the shapes touch (S36)
    for (let i = 0; i < 5 && ivy.state === 'active'; i++) board.step(DT);
    expect(ivy.state).toBe('placed');
    expect(weldedTo(ivy, a)).toBe(true);
    expect(skinIn(board, a)).toBe(true);
    expect(a.body.getType()).toBe('dynamic');
  });

  it('pieces that never touch the Ivy piece keep their normal skin', () => {
    const board = new Board({ seed: 4, platformWidth: 10 });
    const far = dropColumn(board, -4);
    dropColumn(board, 3, { ivy: true });
    for (let i = 0; i < 60 * 2; i++) board.step(DT);
    expect(skinIn(board, far)).toBeFalsy();
  });
});

describe('Puzzle base scenarios (S32)', () => {
  const COL = [[0, 0], [0, 1]];
  // Drop a 1x2 column at x and wait until it lands or is lost.
  function dropColumn(board, x) {
    for (let i = 0; i < 200 && !board.active; i++) board.step(DT);
    const p = board.active;
    board.reshapeActive({ cells: COL, color: 'I' });
    p.body.setPosition({ x, y: p.body.getPosition().y });
    for (let i = 0; i < 60 * 15 && p.state === 'active'; i++) board.step(DT);
    return p;
  }
  const bottomOf = (p) => p.body.getPosition().y - 1; // centred 1x2 column
  const polyTop = (poly) => Math.max(...poly.map(([, y]) => y));
  const baseTop = (snap) => Math.max(...snap.base.map(polyTop));

  it('the default board keeps the classic flat 6-wide base, exposed as polygons in the snapshot', () => {
    const snap = new Board({ seed: 1 }).snapshot();
    expect(snap.scenario).toBe('classic');
    expect(snap.base).toHaveLength(1);
    const xs = snap.base[0].map(([x]) => x);
    expect(Math.min(...xs)).toBeCloseTo(-3, 5);
    expect(Math.max(...xs)).toBeCloseTo(3, 5);
    expect(baseTop(snap)).toBeCloseTo(0, 5);
    expect(snap.height).toBe(0);
  });

  // [scenario, x of a solid landing spot, base top there, start height, width]
  const CASES = [
    ['classic', 0, 0, 0, 6],
    ['narrow', 0, 0, 0, 4],
    ['step', 1.5, 1, 1, 6],
    ['valley', 0, 0, 1, 7],
    ['pillars', -1.75, 0, 0, 5.5],
  ];
  for (const [scenario, x, top, startHeight, width] of CASES) {
    it(`'${scenario}': base in the snapshot, start height ${startHeight}, a piece lands on it`, () => {
      const board = new Board({ seed: 3, scenario });
      expect(board.scenario).toBe(scenario);
      const snap = board.snapshot();
      expect(snap.scenario).toBe(scenario);
      expect(snap.base.length).toBeGreaterThanOrEqual(1);
      for (const poly of snap.base) expect(poly.length).toBeGreaterThanOrEqual(3);
      const xs = snap.base.flat().map(([px]) => px);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(width, 5);
      expect(baseTop(snap)).toBeCloseTo(startHeight, 5);
      expect(board.getTowerHeight()).toBeCloseTo(startHeight, 5);
      expect(snap.height).toBeCloseTo(startHeight, 5);
      const lost = [];
      board.on('lost', (p) => lost.push(p));
      const p = dropColumn(board, x);
      expect(p.state).toBe('placed');
      settle(board, 1);
      expect(lost).toHaveLength(0);
      expect(board.pieces).toContain(p);
      expect(bottomOf(p)).toBeGreaterThan(top - 0.15);
      expect(bottomOf(p)).toBeLessThan(top + 0.3);
    });
  }

  it("'narrow' is 4 wide: a piece dropped at x = 2.6 misses it (lands on classic)", () => {
    const narrow = new Board({ seed: 3, scenario: 'narrow' });
    const lost = [];
    narrow.on('lost', (p) => lost.push(p));
    const p = dropColumn(narrow, 2.6);
    for (let i = 0; i < 60 * 3 && p.state !== 'lost'; i++) narrow.step(DT);
    expect(p.state).toBe('lost');
    const classic = new Board({ seed: 3 });
    expect(dropColumn(classic, 2.6).state).toBe('placed');
  });

  it("'step': the left half stays at y = 0", () => {
    const board = new Board({ seed: 3, scenario: 'step' });
    const p = dropColumn(board, -1.5);
    settle(board, 1);
    expect(bottomOf(p)).toBeCloseTo(0, 1);
  });

  it("'valley': a piece dropped off-centre ends nearer the centre", () => {
    const board = new Board({ seed: 3, scenario: 'valley' });
    const p = dropColumn(board, 2.5);
    expect(p.state).toBe('placed');
    settle(board, 3);
    expect(p.state).toBe('placed');
    expect(Math.abs(p.body.getPosition().x)).toBeLessThan(2);
  });

  it("'pillars': a piece dropped in the gap is lost, one on a pillar lands", () => {
    const board = new Board({ seed: 3, scenario: 'pillars' });
    const lost = [];
    board.on('lost', (p) => lost.push(p));
    const inGap = dropColumn(board, 0);
    for (let i = 0; i < 60 * 3 && inGap.state !== 'lost'; i++) board.step(DT);
    expect(inGap.state).toBe('lost');
    expect(lost).toEqual([inGap]);
    const right = dropColumn(board, 1.75);
    settle(board, 1);
    expect(right.state).toBe('placed');
    expect(bottomOf(right)).toBeCloseTo(0, 1);
  });

  it('raising the terrain moves a non-classic base whole and keeps pieces on top', () => {
    const board = new Board({ seed: 3, scenario: 'step' });
    const p = dropColumn(board, 1.5);
    board.frozen = true;
    if (board.active) board.removePiece(board.active, 'removed');
    settle(board, 1);
    const y0 = p.body.getPosition().y;
    const before = board.snapshot().base;
    const lost = [];
    board.on('lost', (q) => lost.push(q));
    board.raisePlatform(1);
    settle(board, 2);
    expect(board.platformTop).toBeCloseTo(1, 3);
    expect(lost).toHaveLength(0);
    expect(p.state).toBe('placed');
    expect(p.body.getPosition().y).toBeCloseTo(y0 + 1, 1);
    expect(bottomOf(p)).toBeGreaterThan(2 - 0.15);
    const after = board.snapshot().base;
    after.forEach((poly, i) => poly.forEach(([x, y], j) => {
      expect(x).toBeCloseTo(before[i][j][0], 3);
      expect(y).toBeCloseTo(before[i][j][1] + 1, 3);
    }));
    // The empty-board height follows the raised base top (2 on 'step').
    const empty = new Board({ seed: 1, scenario: 'step' });
    empty.raisePlatform(1);
    settle(empty, 1);
    expect(empty.getTowerHeight()).toBeCloseTo(2, 3);
  });
});

describe('real physics on narrow supports (L43, S60)', () => {
  // Drop a custom shape at x on the flat 8-wide base, then stop spawning so
  // nothing else lands on it, and let physics run for `seconds`.
  function standAlone(cells, x = 0, seconds = 4) {
    const board = new Board({ seed: 6, platformWidth: 8 });
    for (let i = 0; i < 200 && !board.active; i++) board.step(DT);
    const p = board.active;
    board.reshapeActive({ cells, color: 'L' });
    p.body.setPosition({ x, y: p.body.getPosition().y });
    for (let i = 0; i < 60 * 15 && p.state === 'active'; i++) board.step(DT);
    board.frozen = true;
    if (board.active) board.removePiece(board.active, 'removed');
    settle(board, seconds);
    return { board, p };
  }
  const tilt = (p) => Math.abs(p.body.getAngle());

  it('the board no longer exports the T26 narrow-support tipping helpers', () => {
    for (const name of ['narrowTip', 'tipPending', 'TIP_MAX_SPAN', 'TIP_MIN_OFFSET', 'TIP_MARGIN', 'TIP_STOP_ANGLE', 'TIP_CONFIRM_TICKS']) {
      expect(boardModule[name]).toBeUndefined();
    }
  });

  // Upside-down L / J on the stem, T on its side: the centre of mass is 0.25
  // off the single supporting cell but still over it, so real physics keeps
  // them standing (S60 withdrew the forced tipping of S31/L59).
  const STANDING = [
    ['upside-down L on its stem', [[1, 0], [1, 1], [1, 2], [0, 2]]],
    ['upside-down J on its stem', [[0, 0], [0, 1], [0, 2], [1, 2]]],
    ['T on its side (one cell down)', [[0, 0], [0, 1], [0, 2], [1, 1]]],
    ['T on its other side', [[1, 0], [1, 1], [1, 2], [0, 1]]],
  ];
  for (const [name, cells] of STANDING) {
    it(`${name} standing alone is not forced to tip over`, () => {
      const { board, p } = standAlone(cells);
      expect(p.state).toBe('placed');
      expect(board.pieces).toContain(p);
      expect(tilt(p)).toBeLessThan(0.05);
    });
  }

  // [name, cells]: balanced or wide supports keep the real physics.
  const STAYS = [
    ['a vertical I', [[0, 0], [0, 1], [0, 2], [0, 3]]],
    ['a 1x2 column', [[0, 0], [0, 1]]],
    ['an L lying flat on its long side', [[0, 0], [1, 0], [2, 0], [0, 1]]],
    ['an upright L (foot down)', [[0, 0], [0, 1], [0, 2], [1, 0]]],
    ['an upside-down T on its centre cell', [[1, 0], [0, 1], [1, 1], [2, 1]]],
  ];
  for (const [name, cells] of STAYS) {
    it(`${name} stays upright where it landed`, () => {
      const { p } = standAlone(cells);
      const x0 = p.body.getPosition().x;
      expect(p.state).toBe('placed');
      expect(tilt(p)).toBeLessThan(0.05);
      expect(Math.abs(p.body.getPosition().x - x0)).toBeLessThan(0.05);
    });
  }

  it('a stacked tower of columns and a bridge over two columns stay put', () => {
    const board = new Board({ seed: 6, platformWidth: 8 });
    const drop = (cells, x) => {
      for (let i = 0; i < 200 && !board.active; i++) board.step(DT);
      const p = board.active;
      board.reshapeActive({ cells, color: 'I' });
      p.body.setPosition({ x, y: p.body.getPosition().y });
      for (let i = 0; i < 60 * 15 && p.state === 'active'; i++) board.step(DT);
      settle(board, 0.5);
      return p;
    };
    const col = [[0, 0], [0, 1]];
    const a = drop(col, -1.5);
    const b = drop(col, 1.5);
    const bridge = drop([[0, 0], [1, 0], [2, 0], [3, 0]], 0); // I over both columns
    const top = drop(col, 0.5); // column standing on the bridge
    const x0 = [a, b, bridge, top].map((p) => p.body.getPosition().x);
    board.frozen = true;
    if (board.active) board.removePiece(board.active, 'removed');
    settle(board, 4);
    [a, b, bridge, top].forEach((p, i) => {
      expect(Math.abs(p.body.getPosition().x - x0[i])).toBeLessThan(0.05);
    });
    for (const p of [a, b, bridge, top]) {
      expect(p.state).toBe('placed');
      expect(tilt(p)).toBeLessThan(0.05);
    }
  });
});

describe('touching a piece from the side (S36)', () => {
  it('pressing toward a neighbour slides the falling piece until it touches it, then the contact releases it', () => {
    const board = new Board({ seed: 2, platformWidth: 10 });
    board.step(DT);
    board.reshapeActive({ cells: [[0, 0], [0, 1]], color: 'I' });
    const p = board.active;
    p.body.setPosition({ x: 1, y: 9 }); // column spans x 0.53..1.47 (physical)
    board.addPlatformExtra(-0.5, 7, 1, 14); // wall face at x = 0, taller than the piece
    expect(board.move(-1)).toBe(true); // x = 0.5: 0.03 gap, no contact yet
    expect(p.state).toBe('active');
    expect(board.move(-1)).toBe(true); // a full half-step would overlap: slide until touching
    expect(p.body.getPosition().x).toBeLessThan(0.5);
    expect(p.body.getPosition().x).toBeGreaterThan(0.44);
    board.step(DT);
    expect(p.state).toBe('placed'); // released by the side contact, high up
    expect(p.body.getPosition().y).toBeGreaterThan(7);
  });

  it('a piece already touching cannot be pushed further into the block', () => {
    const board = new Board({ seed: 2, platformWidth: 10 });
    board.step(DT);
    board.reshapeActive({ cells: [[0, 0], [0, 1]], color: 'I' });
    const p = board.active;
    p.body.setPosition({ x: 0.47, y: 9 });
    board.addPlatformExtra(-0.5, 7, 1, 14);
    const x0 = p.body.getPosition().x;
    board.move(-1);
    expect(p.body.getPosition().x).toBeGreaterThanOrEqual(x0 - 0.011);
  });
});
