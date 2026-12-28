// One player's tower: a planck world with a platform, the controlled active
// piece and every placed piece. Renderer-agnostic so it runs in Node tests,
// for bots and for the local player alike.
import { World, Vec2, Box, Polygon, Transform, AABB, testOverlap, WeldJoint } from 'planck';
import { KINDS, cellsOf, centeredCells } from './pieces.js';
import { mulberry32, createBag } from '../../../shared/rng.js';

export const DT = 1 / 60;
export const GRAVITY = -20;
export const BASE_FALL_SPEED = 3; // blocks per second
export const SOFT_DROP_MULT = 5;
export const FAST_BRICK_MULT = 3;
export const BALLOON_MULT = 0.3;
export const SPAWN_GAP = 9; // blocks above the tower top
export const SPAWN_DELAY = 0.35;
export const LOST_Y = -8;
export const FRICTION = 0.7;
export const ICE_FRICTION = 0.02;
// Physical blocks are slightly smaller than a grid cell so two pieces fit side by
// side (and into slots a hair narrower than a block) without catching on corners.
export const BLOCK_SKIN = 0.03;
// Move/rotate checks tolerate small misalignments of neighbouring pieces.
const CHECK_INSET = 0.1;
// Step used to slide a blocked piece until it touches its neighbour (S36).
const TOUCH_STEP = 0.01;
// Seconds an Ivy piece keeps gluing what it touches after landing (S27).
export const IVY_WINDOW = 1.5;
const KICKS = [0, -0.5, 0.5, -1, 1];
const AUTO_ROTATE_PERIOD = 0.7;
// Puzzle terrain raise: the platform turns kinematic and rises at this speed
// (blocks per second), pushing the tower, until it reaches its target.
export const PLATFORM_RAISE_SPEED = 2;
const MAX_TICKS_PER_STEP = 5;

// Narrow-support tipping (S31, L59). A resting piece balanced flat on one cell
// (support span <= TIP_MAX_SPAN over TIP_CONFIRM_TICKS ticks) with its centre of
// mass more than TIP_MIN_OFFSET off the support centre (upside-down L/J on the
// stem, T on its side) gets a torque that just beats gravity's restoring moment
// about the support edge (+TIP_MARGIN of lever), until the centre of mass passes
// the edge or it tilted TIP_STOP_ANGLE. Real physics would keep it standing.
export const TIP_MAX_SPAN = 1.0;
export const TIP_MIN_OFFSET = 0.15;
export const TIP_MARGIN = 0.1;
export const TIP_STOP_ANGLE = 0.6;
export const TIP_CONFIRM_TICKS = 12;
const TIP_MIN_SPAN = 0.5;
const TIP_REST_SPEED = 0.5; // linear (blocks/s) and angular (rad/s) rest limit
const TIP_NORMAL_Y = 0.7; // contact normal y (support -> body) that counts as support

// True while narrowTip is still watching or tipping the body (not settled):
// a lookahead simulation should not stop early on "at rest" while it is.
export const tipPending = (tip) => !!tip && !tip.hold;

// One tick of narrow-support tipping for a dynamic body, before world.step.
// `tip` is the state returned by the previous call (null at first); returns the
// next one. Resting contact manifolds flicker (a wide support can show a single
// cell for a tick), so the support is the union of the contact points seen while
// the body rests; once that union was wide (or a neighbour holds the body on the
// tip side) the body is left alone until it moves again. Skips non-dynamic
// bodies, welded ones (Ivy groups) and loaded ones (something rests on them).
// Exported so the bot's lookahead world can apply the same rule.
export function narrowTip(body, tip = null) {
  if (body.getType() !== 'dynamic' || body.getJointList()) return null;
  const ups = [];
  const sides = []; // horizontal normals (neighbour -> body) of side contacts
  let loaded = false;
  for (let ce = body.getContactList(); ce; ce = ce.next) {
    const c = ce.contact;
    if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
    const wm = c.getWorldManifold(null);
    if (!wm || !wm.pointCount) continue;
    // World normal points from body A to body B: flip it to point at this body.
    const s = c.getFixtureA().getBody() === body ? -1 : 1;
    const nx = wm.normal.x * s;
    const ny = wm.normal.y * s;
    if (ny > TIP_NORMAL_Y) for (let i = 0; i < wm.pointCount; i++) ups.push(wm.points[i].x);
    else if (ny < -TIP_NORMAL_Y) loaded = true;
    else sides.push(nx);
  }
  if (loaded) return null;
  const com = body.getWorldCenter().x;
  if (!tip?.dir) {
    const moving =
      body.getLinearVelocity().length() > TIP_REST_SPEED ||
      Math.abs(body.getAngularVelocity()) > TIP_REST_SPEED;
    if (moving) return null;
    if (tip?.hold) return tip;
    const w = tip || { lo: Infinity, hi: -Infinity, n: 0 };
    for (const x of ups) {
      w.lo = Math.min(w.lo, x - com);
      w.hi = Math.max(w.hi, x - com);
    }
    w.n++;
    if (w.hi - w.lo > TIP_MAX_SPAN) return { hold: true }; // wide support
    if (w.n < TIP_CONFIRM_TICKS) return w;
    // Decided: tip, or hold until the body moves again. Holds when it is not flat
    // on a face (corner/no support seen), centred (balanced), already outside
    // its support (gravity tips it) or a neighbour on the tip side holds it.
    if (w.hi - w.lo < TIP_MIN_SPAN) return { hold: true };
    const d = -(w.lo + w.hi) / 2; // centre of mass minus support centre
    if (Math.abs(d) <= TIP_MIN_OFFSET || (w.hi - w.lo) / 2 - Math.abs(d) <= 0) return { hold: true };
    const dir = Math.sign(d);
    // Side contact normals point away from the neighbour: one on the tip side.
    if (sides.some((nx) => nx * dir < -TIP_NORMAL_Y)) return { hold: true };
    tip = { dir, a0: body.getAngle() };
  }
  if (Math.abs(body.getAngle() - tip.a0) > TIP_STOP_ANGLE) return null;
  if (!ups.length) return tip;
  const edge = tip.dir > 0 ? Math.max(...ups) : Math.min(...ups);
  const arm = tip.dir * (edge - com); // > 0 while the centre of mass is inside
  if (arm < 0) return null; // past the edge: gravity does the rest
  const g = Math.abs(body.getWorld().getGravity().y);
  body.applyTorque(-tip.dir * body.getMass() * g * (arm + TIP_MARGIN), true);
  return tip;
}

// Puzzle base scenarios (S32, L45). Each is a list of convex parts in base
// coordinates: x centred on 0, y = 0 is the platform top reference (the raised
// terrain adds platformTop), every part has a flat bottom 1 block below y = 0.
// `top` is the base's highest point; `width` its total span (bot planner/renderer).
const BASE_FRICTION = 0.9;
// Valley slopes are slippery so pieces slide inward along the 1:3.5 incline.
const VALLEY_FRICTION = 0.1; // mixed with pieces ~0.26 < tan(slope) ~0.29
const rect = (x0, x1, top) => [[x0, -1], [x1, -1], [x1, top], [x0, top]];
export const SCENARIOS = ['classic', 'narrow', 'step', 'valley', 'pillars'];
const SCENARIO_DEFS = {
  classic: (w) => ({ width: w, top: 0, parts: [rect(-w / 2, w / 2, 0)] }),
  narrow: () => ({ width: 4, top: 0, parts: [rect(-2, 2, 0)] }),
  step: () => ({ width: 6, top: 1, parts: [rect(-3, 0, 0), rect(0, 3, 1)] }),
  valley: () => ({
    width: 7,
    top: 1,
    friction: VALLEY_FRICTION,
    parts: [
      [[-3.5, -1], [0, -1], [0, 0], [-3.5, 1]],
      [[0, -1], [3.5, -1], [3.5, 1], [0, 0]],
    ],
  }),
  pillars: () => ({ width: 5.5, top: 0, parts: [rect(-2.75, -0.75, 0), rect(0.75, 2.75, 0)] }),
};

export class Board {
  constructor({ seed = 1, platformWidth = 6, fallSpeed = BASE_FALL_SPEED, scenario = 'classic' } = {}) {
    this.seed = seed;
    this.rand = mulberry32(seed ^ 0x51ed270b);
    this.draw = createBag(KINDS, mulberry32(seed));
    this.scenario = SCENARIO_DEFS[scenario] ? scenario : 'classic';
    const base = SCENARIO_DEFS[this.scenario](platformWidth);
    this.platformWidth = base.width;
    this.baseHeight = base.top; // base top above the platform top reference
    this.fallSpeed = fallSpeed;
    this.world = new World({ gravity: Vec2(0, GRAVITY) });
    // The whole base is one body (the terrain raise moves it as a unit). Its
    // origin sits 0.5 below the top reference, as the classic box always did.
    this.platform = this.world.createBody({ type: 'static', position: Vec2(0, -0.5) });
    for (const part of base.parts) {
      this.platform.createFixture(Polygon(part.map(([x, y]) => Vec2(x, y + 0.5))), {
        friction: base.friction ?? BASE_FRICTION,
      });
    }
    this.platform.setUserData({ platform: true });

    this.pieces = []; // every piece still in the world, active one included
    this.active = null;
    this.lastPlaced = null;
    this.placedOrder = []; // placed pieces, oldest first (Undo / Bubble / Ghosts)
    this.nextKind = this.draw();
    this.softDrop = false;
    this.spawnTimer = 0;
    this.acc = 0;
    this.time = 0;
    this.idSeq = 0;
    this.frozen = false; // no more spawns (game over / finished)
    // Counters for "next N pieces" modifiers set by spells.
    this.upcoming = { fast: 0, ice: 0 };
    this.pendingMods = {}; // mods applied to the next spawned piece only
    this.effects = []; // { update(board, dt) -> boolean keep, render? }
    this.extras = []; // static platforms, hearts... { body, kind, w, h }
    // Visual dark-spell effects (Mist, Grass), in board time.
    this.fx = { mistUntil: 0, grass: { ids: [], until: 0 } };
    this.listeners = {};
    this.world.on('begin-contact', (c) => this._onContact(c));
  }

  on(event, fn) {
    (this.listeners[event] ||= []).push(fn);
    return () => (this.listeners[event] = this.listeners[event].filter((f) => f !== fn));
  }

  emit(event, ...args) {
    for (const fn of this.listeners[event] || []) fn(...args);
  }

  // ---- simulation -------------------------------------------------------

  step(dt) {
    this.acc = Math.min(this.acc + dt, DT * MAX_TICKS_PER_STEP);
    while (this.acc >= DT - 1e-9) {
      this.acc -= DT;
      this._tick();
    }
  }

  _tick() {
    this.time += DT;
    if (!this.active && !this.frozen) {
      this.spawnTimer -= DT;
      if (this.spawnTimer <= 0) this.spawn();
    }
    const a = this.active;
    if (a) {
      if (a.mods.autoRotate) {
        a.autoRotateTimer = (a.autoRotateTimer || 0) + DT;
        if (a.autoRotateTimer >= AUTO_ROTATE_PERIOD) {
          a.autoRotateTimer = 0;
          this._rotate(1, true);
        }
      }
      a.body.setLinearVelocity(Vec2(0, -this.activeFallSpeed()));
      a.body.setAngularVelocity(0);
    }
    this._tipNarrow();
    this.world.step(DT, 8, 3);
    if (this.active && this._isSupported(this.active)) this._release(this.active);
    this._ivyGlue();
    this.effects = this.effects.filter((e) => e.update(this, DT) !== false);
    for (const p of this.pieces.slice()) {
      if (p.body.getPosition().y < LOST_Y) this.removePiece(p, 'lost');
    }
    this.emit('tick', DT);
  }

  // Narrow-support tipping for every placed piece (S31, L59); see narrowTip.
  _tipNarrow() {
    for (const p of this.pieces) {
      if (p.state !== 'placed') continue;
      p.tip = narrowTip(p.body, p.tip || null);
    }
  }

  activeFallSpeed() {
    const a = this.active;
    if (!a) return 0;
    let v = this.fallSpeed;
    if (a.mods.fast) v *= FAST_BRICK_MULT;
    if (a.mods.balloon) return v * BALLOON_MULT; // the balloon also cancels soft drop
    if (this.softDrop) v *= SOFT_DROP_MULT;
    return v;
  }

  // ---- pieces -------------------------------------------------------------

  spawn() {
    const kind = this.nextKind;
    this.nextKind = this.draw();
    const mods = { ...this.pendingMods };
    this.pendingMods = {};
    for (const key of ['fast', 'ice']) {
      if (this.upcoming[key] > 0) {
        this.upcoming[key]--;
        mods[key] = true;
      }
    }
    const piece = {
      id: ++this.idSeq,
      kind,
      cells: centeredCells(cellsOf(kind)),
      scale: 1,
      color: mods.stone || mods.petrify ? 'stone' : kind,
      state: 'active',
      mods,
      landed: false,
      touching: new Set(),
      body: null,
    };
    const y = Math.max(this.getTowerHeight(), 0) + SPAWN_GAP;
    this._buildBody(piece, Vec2(0, y), 0);
    this.pieces.push(piece);
    this.active = piece;
    this.emit('spawn', piece);
    return piece;
  }

  _buildBody(piece, pos, angle) {
    const body = this.world.createBody({
      type: 'dynamic',
      position: pos,
      angle,
      bullet: true,
      gravityScale: piece.state === 'active' ? 0 : 1,
    });
    const s = piece.scale;
    const friction = piece.mods.ice ? ICE_FRICTION : FRICTION;
    for (const [cx, cy] of piece.cells) {
      const half = 0.5 * s - BLOCK_SKIN;
      body.createFixture(Box(half, half, Vec2(cx * s, cy * s), 0), {
        density: 1,
        friction,
        restitution: 0,
      });
    }
    body.setUserData({ piece });
    piece.body = body;
    return body;
  }

  // Replace the active piece's geometry (Large, Mystery) keeping its place.
  reshapeActive({ cells, scale, color }) {
    const a = this.active;
    if (!a) return false;
    const pos = a.body.getPosition().clone();
    const angle = a.body.getAngle();
    this.world.destroyBody(a.body);
    if (cells) a.cells = centeredCells(cells);
    if (scale) a.scale = scale;
    if (color) a.color = color;
    if (cells && !color) a.color = 'X';
    a.landed = false;
    a.touching.clear();
    this._buildBody(a, pos, angle);
    // Push it upward until it fits so a bigger shape never spawns inside the tower.
    for (let i = 0; i < 40 && !this.canPlace(a, a.body.getPosition(), angle); i++) {
      a.body.setPosition(Vec2(pos.x, a.body.getPosition().y + 0.5));
    }
    return true;
  }

  _release(piece) {
    piece.state = 'placed';
    piece.landed = false;
    const body = piece.body;
    body.setGravityScale(1);
    body.setLinearVelocity(Vec2(0, -Math.min(this.activeFallSpeed(), 4)));
    this.active = null;
    this.lastPlaced = piece;
    this.placedOrder.push(piece);
    this.spawnTimer = SPAWN_DELAY;
    if (piece.mods.stone || piece.mods.petrify) {
      body.setType('static'); // Petrify: anchored where it touched
    }
    if (piece.mods.ivy) {
      // Ivy stays sticky for a short window, so it also glues blocks it
      // touches while settling (S27); see _ivyGlue.
      piece.ivyUntil = this.time + IVY_WINDOW;
      piece.glued = new Set();
      for (const other of piece.touching) this._glue(piece, other);
    }
    this.emit('landed', piece);
  }

  // Weld the Ivy piece to another dynamic block (once). Joints only connect the
  // bodies: both stay dynamic with their own mass and friction, so the glued
  // group still tilts and falls like any other structure (S27).
  _glue(piece, other) {
    const body = piece.body;
    if (other === body || other.getType() !== 'dynamic' || piece.glued.has(other)) return;
    if (!other.getUserData()?.piece) return; // glue to blocks only
    piece.glued.add(other);
    this.world.createJoint(WeldJoint({}, body, other, body.getWorldCenter()));
    // Only blocks the Ivy actually glues wear the ivy skin (S37, S41, L58).
    other.getUserData().piece.mods.ivyGlued = true;
  }

  // Called after each physics step (never inside contact callbacks). Welds only
  // inside the Ivy window (S27, L38); later contacts neither glue nor skin.
  _ivyGlue() {
    for (const p of this.pieces) {
      if (!p.ivyUntil || p.state !== 'placed' || this.time > p.ivyUntil) continue;
      for (let ce = p.body.getContactList(); ce; ce = ce.next) {
        const c = ce.contact;
        if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
        this._glue(p, ce.other);
      }
    }
  }

  removePiece(piece, reason = 'removed') {
    if (piece.state === 'lost' || piece.state === 'removed') return;
    const wasActive = this.active === piece;
    this.world.destroyBody(piece.body);
    this.pieces = this.pieces.filter((p) => p !== piece);
    this.placedOrder = this.placedOrder.filter((p) => p !== piece);
    if (this.lastPlaced === piece) this.lastPlaced = this.placedOrder.at(-1) || null;
    piece.state = reason;
    if (wasActive) {
      this.active = null;
      this.spawnTimer = SPAWN_DELAY;
    }
    this.emit(reason, piece);
  }

  // ---- terrain (Puzzle) -------------------------------------------------------

  // World y of the platform's top reference (0 until the terrain is raised).
  get platformTop() {
    return +(this.platform.getPosition().y + 0.5).toFixed(6);
  }

  // World y of the base's highest point (platformTop + 1 on 'step'/'valley').
  get baseTop() {
    return +(this.platformTop + this.baseHeight).toFixed(6);
  }

  // Base parts as world-coordinate polygons [[x, y], ...] (renderer, network).
  basePolygons() {
    const xf = this.platform.getTransform();
    const out = [];
    for (let f = this.platform.getFixtureList(); f; f = f.getNext()) {
      const verts = f.getShape().m_vertices;
      out.unshift(
        verts.map((v) => {
          const w = Transform.mulVec2(xf, v);
          return [+w.x.toFixed(3), +w.y.toFixed(3)];
        }),
      );
    }
    return out;
  }

  // Raise the terrain by `blocks`, smoothly: the platform becomes kinematic and
  // pushes the tower up, then turns static again. Repeated calls add up.
  raisePlatform(blocks = 1) {
    const raising = this.platformTarget != null;
    this.platformTarget = (raising ? this.platformTarget : this.platformTop) + blocks;
    if (raising) return;
    const body = this.platform;
    body.setType('kinematic');
    body.setLinearVelocity(Vec2(0, PLATFORM_RAISE_SPEED));
    this.effects.push({
      update: (board, dt) => {
        const remaining = board.platformTarget - board.platformTop;
        if (remaining <= 1e-6) {
          body.setLinearVelocity(Vec2(0, 0));
          body.setTransform(Vec2(0, board.platformTarget - 0.5), 0);
          body.setType('static');
          board.platformTarget = null;
          return false;
        }
        // Slow down on the last tick so it stops exactly at the target.
        body.setLinearVelocity(Vec2(0, Math.min(PLATFORM_RAISE_SPEED, remaining / dt)));
        return true;
      },
    });
  }

  // ---- extras (Tower Piece platforms, Extra Life hearts) ----------------------

  // Static solid block centred at (x, y).
  addPlatformExtra(x, y, w = 3, h = 1) {
    const body = this.world.createBody({ type: 'static', position: Vec2(x, y) });
    body.createFixture(Box(w / 2, h / 2), { friction: 0.9 });
    const extra = { body, kind: 'platform', w, h };
    body.setUserData({ extra });
    this.extras.push(extra);
    return extra;
  }

  // Static sensor centred at (x, y): pieces pass through it, firing 'sensor'.
  addHeartExtra(x, y, size = 1) {
    const body = this.world.createBody({ type: 'static', position: Vec2(x, y) });
    body.createFixture(Box(size / 2, size / 2), { isSensor: true });
    const extra = { body, kind: 'heart', w: size, h: size };
    body.setUserData({ extra });
    this.extras.push(extra);
    return extra;
  }

  // Never call from a contact callback (world is locked during step).
  removeExtra(extra) {
    if (!this.extras.includes(extra)) return false;
    this.world.destroyBody(extra.body);
    this.extras = this.extras.filter((e) => e !== extra);
    return true;
  }

  _onContact(contact) {
    const fa = contact.getFixtureA();
    const fb = contact.getFixtureB();
    if (fa.isSensor() || fb.isSensor()) {
      const [sensor, other] = fa.isSensor() ? [fa, fb] : [fb, fa];
      this.emit('sensor', sensor, other.getBody());
      return;
    }
    const ba = fa.getBody();
    const bb = fb.getBody();
    const pa = ba.getUserData()?.piece;
    const pb = bb.getUserData()?.piece;
    if (pa && pb) this.emit('pieceContact', pa, pb);
  }

  // True when the falling piece touches any block, the floor or a wall: from
  // below or from the side, a real contact releases it to normal physics (S33).
  // Also records every body it touches (Ivy welds to them on release).
  _isSupported(piece) {
    let touched = false;
    for (let ce = piece.body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
      piece.touching.add(ce.other);
      touched = true;
    }
    return touched;
  }

  // ---- controls -------------------------------------------------------------

  move(dir) {
    const a = this.active;
    if (!a) return false;
    const pos = a.body.getPosition();
    const angle = a.body.getAngle();
    const target = Vec2(pos.x + dir * 0.5, pos.y);
    if (this.canPlace(a, target, angle)) {
      a.body.setTransform(target, angle);
      return true;
    }
    // The half-step does not fit: slide toward the block until the physical
    // shapes touch, so the side contact releases the piece (S36, S33).
    if (!this.canPlace(a, pos, angle, BLOCK_SKIN)) return false; // already touching
    for (let d = TOUCH_STEP; d < 0.5; d += TOUCH_STEP) {
      const probe = Vec2(pos.x + dir * d, pos.y);
      if (!this.canPlace(a, probe, angle, BLOCK_SKIN)) {
        // One more tiny step so the physics engine registers the contact
        // (at exactly the skin distance it does not create one yet).
        a.body.setTransform(Vec2(probe.x + dir * TOUCH_STEP, pos.y), angle);
        return true;
      }
    }
    return false;
  }

  rotate(dir = 1) {
    return this._rotate(dir, false);
  }

  _rotate(dir, forced) {
    const a = this.active;
    if (!a || (a.mods.noRotate && !forced)) return false;
    const pos = a.body.getPosition();
    const angle = a.body.getAngle() + (dir * Math.PI) / 2;
    for (const k of KICKS) {
      const target = Vec2(pos.x + k, pos.y);
      if (this.canPlace(a, target, angle)) {
        a.body.setTransform(target, angle);
        return true;
      }
    }
    return false;
  }

  setSoftDrop(on) {
    this.softDrop = !!on;
  }

  // True when the piece's (slightly inset) cells overlap nothing at pos/angle.
  // `inset` shrinks each cell for the test: CHECK_INSET tolerates small
  // misalignments; BLOCK_SKIN tests the real physical shapes (touching counts).
  canPlace(piece, pos, angle, inset = CHECK_INSET) {
    const xf = new Transform(pos, angle);
    const s = piece.scale;
    const half = 0.5 * s - inset;
    const aabb = new AABB();
    for (const [cx, cy] of piece.cells) {
      const shape = Box(half, half, Vec2(cx * s, cy * s), 0);
      shape.computeAABB(aabb, xf, 0);
      let hit = false;
      this.world.queryAABB(aabb, (fixture) => {
        const body = fixture.getBody();
        if (body === piece.body || fixture.isSensor()) return true;
        if (testOverlap(shape, 0, fixture.getShape(), 0, xf, body.getTransform())) {
          hit = true;
          return false;
        }
        return true;
      });
      if (hit) return false;
    }
    return true;
  }

  // ---- measurements ----------------------------------------------------------

  // Highest point of any placed piece in world y; never below the base top
  // (0 on a flat base, 1 on 'step'/'valley', higher once the terrain was raised).
  getTowerHeight() {
    let top = Math.max(0, this.baseTop);
    const aabb = new AABB();
    for (const p of this.pieces) {
      if (p.state !== 'placed') continue;
      const xf = p.body.getTransform();
      for (let f = p.body.getFixtureList(); f; f = f.getNext()) {
        f.getShape().computeAABB(aabb, xf, 0);
        top = Math.max(top, aabb.upperBound.y);
      }
    }
    return top;
  }

  // Placed pieces that are nearly at rest: used for goal checks.
  isSettled(speed = 0.6) {
    return this.pieces.every(
      (p) => p.state !== 'placed' || p.body.getLinearVelocity().length() < speed,
    );
  }

  // Plain-data view of the board for rendering and the network.
  snapshot() {
    return {
      pieces: this.pieces.map((p) => {
        const pos = p.body.getPosition();
        return {
          id: p.id,
          cells: p.cells,
          scale: p.scale,
          color: p.color,
          x: +pos.x.toFixed(3),
          y: +pos.y.toFixed(3),
          a: +p.body.getAngle().toFixed(4),
          active: p === this.active,
          state: p.state,
          mods: p.mods,
        };
      }),
      extras: this.extras.map((e) => ({
        kind: e.kind,
        x: e.body.getPosition().x,
        y: e.body.getPosition().y,
        w: e.w,
        h: e.h,
      })),
      fx: {
        mist: this.time < this.fx.mistUntil,
        grass: this.time < this.fx.grass.until ? [...this.fx.grass.ids] : [],
      },
      platformWidth: this.platformWidth,
      platformTop: this.platformTop,
      scenario: this.scenario,
      base: this.basePolygons(),
      height: this.getTowerHeight(),
      nextKind: this.nextKind,
    };
  }
}
