// Bot rivals: a placement planner that scores candidate drops without
// stepping physics, and a controller that drives a Board with human-like
// reaction delays. Uses only the Board public API and read-only world queries.
import { World, Vec2, Box, AABB, Transform, testOverlap, WeldJoint } from 'planck';
import { DT, GRAVITY, BLOCK_SKIN, FRICTION, ICE_FRICTION, narrowTip, tipPending } from './board.js';

// Tuned so bots stay beatable: only hard bots soft-drop.
export const REACTION = { easy: 0.4, normal: 0.25, hard: 0.08 };
const EASY_ERROR_CHANCE = 0.3;
const SWEEP_STEP = 0.25;
const REFINE_ITERS = 6;
const FALL_FLOOR = -1.5; // a piece bottom below this has missed the platform
const SURFACE_EPS = 0.08;
// Ray offsets under a cell, in half-cell units, to find what really holds it.
const SUPPORT_RAYS = [-0.9, -0.45, 0, 0.45, 0.9];
// Sweep boxes are slightly larger than canPlace's inset boxes: a falling box
// that is flush with a neighbour catches on its top corner, so flush counts.
const SWEEP_SHRINK = 0.005;
const IDENTITY = new Transform(Vec2(0, 0), 0);

export const DEFAULT_WEIGHTS = {
  top: 1.0, // resulting piece top
  maxTop: 0.4, // resulting overall surface top
  holes: 3.0, // gap area under the piece
  bump: 0.5, // surface roughness
  centre: 0.3, // distance from the platform centre
  outside: 60, // per cell whose centre is off the platform
  edge: 2, // per cell fraction poking over the platform edge
  air: 200, // piece misses everything below it
  unstable: 8, // centroid outside the supported span (tips over)
  overhang: 0.8, // per column floating above a gap
  margin: 0.3, // centroid must sit this far inside the supported span
  rot: 0.01, // tie-break: fewer rotations
};

// Axis-aligned cell boxes of `piece` at (x, y, angle), world coordinates.
function cellBoxes(piece, x, y, angle) {
  const c = Math.round(Math.cos(angle));
  const s = Math.round(Math.sin(angle));
  const k = piece.scale || 1;
  return piece.cells.map(([cx, cy]) => ({
    x: x + (cx * c - cy * s) * k,
    y: y + (cx * s + cy * c) * k,
    h: 0.5 * k,
  }));
}

// First surface hit straight below (x, fromY), ignoring the active piece and sensors.
function surfaceBelow(board, x, fromY, ignore) {
  let hitY = null;
  board.world.rayCast(Vec2(x, fromY), Vec2(x, FALL_FLOOR - 10), (fixture, point, _n, fraction) => {
    if (fixture.isSensor() || fixture.getBody() === ignore) return -1;
    hitY = point.y;
    return fraction;
  });
  return hitY;
}

function heightProfile(board, ignore, fromY) {
  const half = board.platformWidth / 2;
  const xs = [];
  for (let x = -half + 0.25; x < half; x += 0.5) xs.push(x);
  return xs.map((x) => ({ x, h: Math.max(0, surfaceBelow(board, x, fromY, ignore) ?? 0) }));
}

// Read-only overlap test of the virtual piece against the world.
function fits(board, piece, x, y, angle) {
  const aabb = new AABB();
  for (const b of cellBoxes(piece, x, y, angle)) {
    const shape = Box(b.h - SWEEP_SHRINK, b.h - SWEEP_SHRINK, Vec2(b.x, b.y), 0);
    shape.computeAABB(aabb, IDENTITY, 0);
    let hit = false;
    board.world.queryAABB(aabb, (fixture) => {
      const body = fixture.getBody();
      if (body === piece.body || fixture.isSensor()) return true;
      if (testOverlap(shape, 0, fixture.getShape(), 0, IDENTITY, body.getTransform())) {
        hit = true;
        return false;
      }
      return true;
    });
    if (hit) return false;
  }
  return true;
}

// Lowest y the piece can fall to at column x, sweeping downward.
function dropY(board, piece, x, startY, angle) {
  if (!board.canPlace(piece, Vec2(x, startY), angle)) return null;
  let ok = startY;
  let y = startY;
  for (;;) {
    y -= SWEEP_STEP;
    if (y < FALL_FLOOR - 4) return { y: ok, air: true };
    if (!fits(board, piece, x, y, angle)) break;
    ok = y;
  }
  let lo = y;
  for (let i = 0; i < REFINE_ITERS; i++) {
    const mid = (lo + ok) / 2;
    if (fits(board, piece, x, mid, angle)) ok = mid;
    else lo = mid;
  }
  return { y: ok, air: false };
}

function scoreDrop(board, piece, x, y, angle, profile, W) {
  const boxes = cellBoxes(piece, x, y, angle);
  const half = board.platformWidth / 2;
  let top = -Infinity;
  let outside = 0;
  let edge = 0;
  const cols = new Map(); // column x -> lowest bottom
  for (const b of boxes) {
    top = Math.max(top, b.y + b.h);
    // A cell whose centre is off the base hangs in the void; a cell that only
    // pokes over the edge (the 2-wide pillars never align with the half-step
    // grid) is a small cost, weighted by how much of it sticks out.
    if (Math.abs(b.x) > half + 0.01) outside++;
    else edge += Math.max(0, Math.abs(b.x) + b.h - half) / (2 * b.h);
    const key = Math.round(b.x * 4) / 4;
    const col = cols.get(key);
    if (!col || b.y - b.h < col.bottom) cols.set(key, { x: b.x, h: b.h, bottom: b.y - b.h });
  }
  let holes = 0;
  let supported = false;
  let overhang = 0;
  let supLo = Infinity;
  let supHi = -Infinity;
  for (const col of cols.values()) {
    let gap = Infinity;
    let lo = Infinity;
    let hi = -Infinity;
    for (const dx of SUPPORT_RAYS) {
      // Start inside the virtual cell: the support may overlap its bottom by the
      // canPlace inset, and rays starting inside a fixture do not report it.
      const rx = col.x + dx * col.h;
      const hit = surfaceBelow(board, rx, col.bottom + 0.5 * col.h, piece.body);
      if (hit === null || hit <= FALL_FLOOR) continue;
      const g = Math.max(0, col.bottom - hit);
      gap = Math.min(gap, g);
      if (g < SURFACE_EPS) {
        // The supported span is where rays actually touch, not the whole
        // column: a cell resting on a pillar's corner barely holds anything.
        lo = Math.min(lo, rx);
        hi = Math.max(hi, rx);
      }
    }
    if (gap === Infinity) {
      holes += 4; // nothing at all under this column
      continue;
    }
    if (gap < SURFACE_EPS) {
      supported = true;
      supLo = Math.min(supLo, lo);
      supHi = Math.max(supHi, hi);
    } else {
      overhang++;
      holes += gap * 2 * col.h;
    }
  }
  const cx = boxes.reduce((sum, b) => sum + b.x, 0) / boxes.length;
  const unstable = supported && (cx < supLo + W.margin || cx > supHi - W.margin);
  const after = profile.map((p) => {
    let h = p.h;
    for (const b of boxes) if (Math.abs(p.x - b.x) < b.h) h = Math.max(h, b.y + b.h);
    return h;
  });
  // Pad with the void beyond the edges so edge stacking is not a free flat side.
  const padded = [0, ...after, 0];
  let bump = 0;
  for (let i = 1; i < padded.length; i++) bump += Math.abs(padded[i] - padded[i - 1]);
  const maxTop = Math.max(...after);
  const air = !supported || bottomOf(boxes) < FALL_FLOOR + 0.5;
  const features = { top, maxTop, holes, bump, outside, edge, overhang, unstable, air };
  const score = -(
    W.top * top +
    W.maxTop * maxTop +
    W.holes * holes +
    W.bump * bump +
    W.centre * Math.abs(x) +
    W.outside * outside +
    W.edge * edge +
    W.overhang * overhang +
    (unstable ? W.unstable : 0) +
    (air ? W.air : 0)
  );
  return { score, features };
}

function bottomOf(boxes) {
  return Math.min(...boxes.map((b) => b.y - b.h));
}

// Every reachable drop {x, y, rotations, score, features} for the active
// piece, scored; never mutates the board. `weights` overrides DEFAULT_WEIGHTS.
export function evaluatePlacements(board, { weights } = {}) {
  const W = weights ? { ...DEFAULT_WEIGHTS, ...weights } : DEFAULT_WEIGHTS;
  const piece = board.active;
  if (!piece || !piece.body) return [];
  const pos = piece.body.getPosition();
  const angle0 = piece.body.getAngle();
  const extent = 2.5 * (piece.scale || 1);
  const towerTop = Math.max(board.getTowerHeight(), 0);
  const startY = Math.max(pos.y, towerTop + extent + 0.5);
  const fromY = startY + extent + 5;
  const profile = heightProfile(board, piece.body, fromY);
  const reach = board.platformWidth / 2 + 2;
  const maxRot = piece.mods && piece.mods.noRotate ? 0 : 3;
  // Targets are whole half-steps away from the current x so moves land exactly.
  const kMin = Math.ceil((-reach - pos.x) * 2 - 1e-9);
  const kMax = Math.floor((reach - pos.x) * 2 + 1e-9);
  const out = [];
  for (let r = 0; r <= maxRot; r++) {
    const angle = angle0 + (r * Math.PI) / 2;
    for (let k = kMin; k <= kMax; k++) {
      const x = pos.x + k * 0.5;
      const drop = dropY(board, piece, x, startY, angle);
      if (!drop) continue;
      const { score, features } = drop.air
        ? { score: -1e6, features: { air: true } }
        : scoreDrop(board, piece, x, drop.y, angle, profile, W);
      out.push({ x, y: drop.y, rotations: r, score: score - W.rot * r, features });
    }
  }
  return out;
}

// ---- physics lookahead ---------------------------------------------------
// The heuristic cannot see slopes, partial supports over a gap or a tower that
// tips under the new weight. The best few candidates are therefore replayed in
// a throw-away copy of the world (the board's own world is never stepped).
export const SIM = {
  candidates: 10, // best heuristic candidates replayed (one per frame)
  time: 1.8, // seconds of physics per candidate
  lostDrop: 2, // below the base top by this much = falling off
  lost: 60, // per block that falls off the base
  move: 3, // per block of displacement beyond settleMove
  tilt: 4, // per radian of rotation beyond settleTilt
  spin: 5, // per rad/s still spinning at the end
  settleMove: 0.3,
  settleTilt: 0.15,
  restCheck: 6, // steps between at-rest checks
  restSpeed: 0.05, // below this (blocks/s, rad/s) a body is at rest
};

// Copy of every solid body of the board (the active piece excluded), with the
// Ivy welds between them. `tips` holds each dynamic copy's narrow-tip state.
function cloneWorld(board, ignore) {
  const world = new World({ gravity: Vec2(0, GRAVITY) });
  const bodies = [];
  const tips = [];
  const copies = new Map();
  for (let b = board.world.getBodyList(); b; b = b.getNext()) {
    if (b === ignore) continue;
    let copy = null;
    for (let f = b.getFixtureList(); f; f = f.getNext()) {
      if (f.isSensor()) continue;
      if (!copy) {
        const dynamic = b.getType() === 'dynamic';
        copy = world.createBody({
          type: dynamic ? 'dynamic' : 'static',
          position: b.getPosition().clone(),
          angle: b.getAngle(),
          linearVelocity: dynamic ? b.getLinearVelocity().clone() : Vec2(0, 0),
          angularVelocity: dynamic ? b.getAngularVelocity() : 0,
          gravityScale: b.getGravityScale(),
        });
      }
      copy.createFixture(f.getShape(), {
        density: f.getDensity(),
        friction: f.getFriction(),
        restitution: f.getRestitution(),
      });
    }
    if (!copy) continue;
    copies.set(b, copy);
    if (copy.getType() === 'dynamic') {
      bodies.push(copy);
      const tip = b.getUserData()?.piece?.tip;
      tips.push(tip ? { ...tip } : null);
    }
  }
  for (let j = board.world.getJointList(); j; j = j.getNext()) {
    const a = copies.get(j.getBodyA());
    const b = copies.get(j.getBodyB());
    if (a && b) world.createJoint(WeldJoint({}, a, b, j.getAnchorA()));
  }
  return { world, bodies, tips };
}

// Penalty for dropping the piece at candidate c: blocks that fall off and how
// much the piece and the tower move or tilt in the next SIM.time seconds.
function simulatePenalty(board, piece, c, angle0) {
  const { world, bodies, tips } = cloneWorld(board, piece.body);
  const k = piece.scale || 1;
  const body = world.createBody({
    type: 'dynamic',
    position: Vec2(c.x, c.y),
    angle: angle0 + (c.rotations * Math.PI) / 2,
    linearVelocity: Vec2(0, -Math.min(board.fallSpeed, 4)),
  });
  const friction = piece.mods && piece.mods.ice ? ICE_FRICTION : FRICTION;
  const half = 0.5 * k - BLOCK_SKIN;
  for (const [cx, cy] of piece.cells) {
    body.createFixture(Box(half, half, Vec2(cx * k, cy * k), 0), { density: 1, friction, restitution: 0 });
  }
  bodies.push(body);
  tips.push(null);
  const start = bodies.map((b) => ({ p: b.getPosition().clone(), a: b.getAngle() }));
  // Stop early once everything is at rest: a still tower stays still.
  const steps = Math.round(SIM.time / DT);
  for (let i = 1; i <= steps; i++) {
    // Same narrow-support tipping rule as the board (S31): a body on a
    // single off-centre cell tips, and a pending tip is not "at rest".
    for (let n = 0; n < bodies.length; n++) tips[n] = narrowTip(bodies[n], tips[n]);
    world.step(DT, 8, 3);
    if (i % SIM.restCheck === 0 && bodies.every((b, n) => atRest(b) && !tipPending(tips[n]))) break;
  }
  const floor = board.platformTop - SIM.lostDrop;
  let penalty = 0;
  bodies.forEach((b, i) => {
    const blocks = b.getFixtureList() ? countFixtures(b) : 1;
    const p = b.getPosition();
    if (p.y < floor) {
      penalty += SIM.lost * blocks;
      return;
    }
    const moved = Math.hypot(p.x - start[i].p.x, p.y - start[i].p.y);
    const tilt = Math.abs(b.getAngle() - start[i].a);
    penalty += SIM.move * Math.max(0, moved - SIM.settleMove);
    penalty += SIM.tilt * Math.max(0, tilt - SIM.settleTilt);
    penalty += SIM.spin * Math.abs(b.getAngularVelocity());
  });
  return penalty;
}

function atRest(b) {
  return b.getLinearVelocity().lengthSquared() < SIM.restSpeed ** 2 && Math.abs(b.getAngularVelocity()) < SIM.restSpeed;
}

function countFixtures(body) {
  let n = 0;
  for (let f = body.getFixtureList(); f; f = f.getNext()) n++;
  return n;
}

// Best {x, y, rotations, score} for the active piece; never mutates the board.
// `simulate: false` skips the physics lookahead (heuristic only).
export function planPlacement(board, opts = {}) {
  const search = startSearch(board, opts);
  if (!search) return null;
  while (stepSearch(board, search));
  return search.best;
}

// Incremental planner: heuristic ranking now, then one physics replay per
// stepSearch call, so a Bot spreads the cost over several frames.
function startSearch(board, opts) {
  const piece = board.active;
  if (!piece || !piece.body) return null;
  const ranked = evaluatePlacements(board, opts).sort((a, b) => b.score - a.score);
  if (!ranked.length) {
    return { piece, pending: [], best: { x: piece.body.getPosition().x, y: null, rotations: 0, score: -Infinity, risk: 0 } };
  }
  const pending = opts.simulate === false ? [] : ranked.slice(0, SIM.candidates);
  return { piece, angle0: piece.body.getAngle(), pending, simulated: false, best: toPlan(ranked[0], 0) };
}

// Replays the next pending candidate; false once nothing is left.
function stepSearch(board, search) {
  const c = search.pending.shift();
  if (!c) return false;
  const risk = simulatePenalty(board, search.piece, c, search.angle0);
  if (!search.simulated || c.score - risk > search.best.score) search.best = toPlan(c, risk);
  search.simulated = true;
  return search.pending.length > 0;
}

function toPlan(c, risk) {
  return { x: c.x, y: c.y, rotations: c.rotations, score: c.score - risk, risk };
}

export class Bot {
  constructor(board, { level = 'normal', rand = Math.random, weights } = {}) {
    this.board = board;
    this.weights = weights;
    this.level = REACTION[level] ? level : 'normal';
    this.delay = REACTION[this.level];
    this.rand = rand;
    this.piece = null;
    this.plan = null;
    this.search = null; // planner search in progress (one replay per frame)
    this.rotLeft = 0;
    this.timer = 0;
    this.blocked = 0;
    this.aligned = false;
  }

  _newPiece(piece) {
    const board = this.board;
    this.piece = piece;
    this.timer = 0;
    this.blocked = 0;
    this.aligned = false;
    board.setSoftDrop(false);
    // Heuristic ranking on the spawn frame; physics replays on the next ones.
    this.search = startSearch(board, { weights: this.weights });
    this.plan = null;
  }

  // One physics replay per frame; the plan is fixed once the search is done.
  // The reaction delay keeps running meanwhile, so the bot is not slower.
  _refine() {
    if (this.search && stepSearch(this.board, this.search)) return;
    const plan = (this.search && this.search.best) || { x: 0, rotations: 0, score: 0 };
    this.search = null;
    if (this.level === 'easy' && this.rand() < EASY_ERROR_CHANCE) {
      const off = this.rand() < 0.5 ? 0.5 : 1;
      plan.x += this.rand() < 0.5 ? -off : off;
    }
    this.plan = plan;
    this.rotLeft = plan.rotations;
  }

  update(dt) {
    const board = this.board;
    const a = board.active;
    if (board.frozen || !a) {
      if (this.piece) board.setSoftDrop(false);
      this.piece = null;
      return;
    }
    if (a !== this.piece) this._newPiece(a);
    else if (!this.plan) this._refine();
    if (this.aligned) return;
    this.timer += dt;
    if (!this.plan || this.timer + 1e-9 < this.delay) return;
    this.timer = 0;
    this._act(a);
  }

  _act(a) {
    const board = this.board;
    if (this.rotLeft > 0) {
      if (board.rotate(1)) this.rotLeft--;
      else this.rotLeft = 0; // chained or no room: give up on rotating
      return;
    }
    const dx = this.plan.x - a.body.getPosition().x;
    if (Math.abs(dx) > 0.25 && this.blocked < 2) {
      if (board.move(Math.sign(dx))) this.blocked = 0;
      else this.blocked++;
      return;
    }
    this.aligned = true;
    if (this.level === 'hard') board.setSoftDrop(true);
  }

  // Pick 0 (light) or 1 (dark) from a [light, dark] offer; -1 when none.
  // ctx: { myHeight, rivalHeight, lives } (all optional).
  chooseMagic(offer, ctx = {}) {
    if (!offer || !offer.length) return -1;
    if (offer.length < 2 || offer[1] == null) return 0;
    if (ctx.lives === 1 && offer[0] === 'extraLife') return 0;
    if (ctx.myHeight != null && ctx.rivalHeight != null) {
      return ctx.myHeight >= ctx.rivalHeight ? 1 : 0; // ahead: attack; behind: build
    }
    if (this.magicPick == null) this.magicPick = this.rand() < 0.5 ? 1 : 0;
    return this.magicPick;
  }
}
