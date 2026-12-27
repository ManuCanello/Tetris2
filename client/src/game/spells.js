// Spell engine (§4): light spells help the caster, dark spells (and the
// Super / Super Duper combos) hinder the target. `castSpell` mutates a Board
// and returns true when the spell was applied.
import { Vec2, AABB } from 'planck';
import { MYSTERY_SHAPES } from './pieces.js';

export const LIGHT = ['petrify', 'ivy', 'towerPiece', 'autoBuild', 'extraLife', 'undo'];
export const DARK = [
  'large', 'mystery', 'slowDown', 'fastBrick', 'iceBrick', 'autoRotate',
  'noRotate', 'bubble', 'ghosts', 'mist', 'grass',
];
export const COMBOS = ['super', 'superDuper'];

export const LARGE_SCALE = 1.6;
const BUBBLE_GRAVITY = -0.15;
const BUBBLE_RISE = 8;
const BUBBLE_TIME = 8;
const GHOST_LIFT = 22; // upward force per unit mass (gravity is 20)
const GHOST_DRIFT = 1.5;
const GHOST_RISE = 6;
const GHOST_TIME = 7;
const CONTACT_GRACE = 0.25; // ignore contacts right after casting
const MIST_TIME = 12;
const GRASS_TIME = 15;
const GRASS_RADIUS = 2.5;

const COMBO_PARTS = {
  super: ['large', 'noRotate'],
  superDuper: ['large', 'mystery', 'noRotate', 'fastBrick'],
};

export function isDark(name) {
  return DARK.includes(name) || COMBOS.includes(name);
}

export function castSpell(board, name, ctx = {}) {
  const c = { rand: Math.random, onLife: () => {}, ...ctx };
  if (COMBO_PARTS[name]) {
    // Apply every part; succeed when at least one part landed.
    return COMBO_PARTS[name].map((part) => castSpell(board, part, c)).some(Boolean);
  }
  const fn = SPELLS[name];
  return fn ? fn(board, c) : false;
}

const SPELLS = {
  petrify: (b) => {
    const ok = setMod(b, 'petrify');
    if (b.active) b.active.color = 'stone';
    return ok;
  },
  ivy: (b) => setMod(b, 'ivy'),
  towerPiece: (b) => towerPiece(b),
  autoBuild: (b) => ((b.upcoming.auto = 5), true),
  extraLife: (b, c) => extraLife(b, c),
  undo: (b) => {
    if (!b.lastPlaced) return false;
    b.removePiece(b.lastPlaced, 'removed');
    return true;
  },
  large: (b) => b.reshapeActive({ scale: LARGE_SCALE }),
  mystery: (b, c) => {
    if (!b.active) return false;
    const i = Math.min(MYSTERY_SHAPES.length - 1, Math.floor(c.rand() * MYSTERY_SHAPES.length));
    return b.reshapeActive({ cells: MYSTERY_SHAPES[i] });
  },
  slowDown: (b) => setMod(b, 'balloon'),
  fastBrick: (b) => ((b.upcoming.fast = 5), true),
  iceBrick: (b) => ((b.upcoming.ice = 4), true),
  autoRotate: (b) => setMod(b, 'autoRotate'),
  noRotate: (b) => setMod(b, 'noRotate'),
  bubble: (b) => bubble(b),
  ghosts: (b, c) => ghosts(b, c),
  mist: (b) => ((b.fx.mistUntil = b.time + MIST_TIME), true),
  grass: (b) => grass(b),
};

// Piece mods target the active piece, or the next one while none is falling.
function setMod(board, key) {
  if (board.active) board.active.mods[key] = true;
  else board.pendingMods[key] = true;
  return true;
}

// Top of the tower and the horizontal extent of the blocks near it.
function towerTop(board) {
  const aabb = new AABB();
  const boxes = [];
  for (const p of board.pieces) {
    if (p.state !== 'placed') continue;
    const xf = p.body.getTransform();
    for (let f = p.body.getFixtureList(); f; f = f.getNext()) {
      f.getShape().computeAABB(aabb, xf, 0);
      boxes.push([aabb.lowerBound.x, aabb.upperBound.x, aabb.upperBound.y]);
    }
  }
  if (!boxes.length) {
    const half = board.platformWidth / 2;
    return { top: 0, minX: -half, maxX: half };
  }
  const top = Math.max(...boxes.map((bx) => bx[2]));
  const near = boxes.filter((bx) => bx[2] >= top - 2);
  return {
    top,
    minX: Math.min(...near.map((bx) => bx[0])),
    maxX: Math.max(...near.map((bx) => bx[1])),
  };
}

function areaFree(board, x, y, w, h) {
  const aabb = new AABB(Vec2(x - w / 2 + 0.02, y - h / 2 + 0.02), Vec2(x + w / 2 - 0.02, y + h / 2 - 0.02));
  let free = true;
  board.world.queryAABB(aabb, (f) => {
    if (f.isSensor()) return true;
    const fa = f.getAABB(0);
    if (fa.lowerBound.x < aabb.upperBound.x && fa.upperBound.x > aabb.lowerBound.x &&
      fa.lowerBound.y < aabb.upperBound.y && fa.upperBound.y > aabb.lowerBound.y) {
      free = false;
      return false;
    }
    return true;
  });
  return free;
}

function towerPiece(board) {
  const W = 3, H = 1;
  const { top, minX, maxX } = towerTop(board);
  const half = board.platformWidth / 2;
  // The side whose tower edge is farther from the platform edge has more room.
  const leftFirst = minX + half >= half - maxX;
  const sides = leftFirst ? [-1, 1] : [1, -1];
  for (const below of [1, 1.5, 2]) {
    const y = top - below - H / 2;
    for (const side of sides) {
      const edge = side < 0 ? minX : maxX;
      for (let k = 0; k < 8; k++) {
        const x = edge + side * (W / 2 + k * 0.5);
        if (areaFree(board, x, y, W, H)) {
          board.addPlatformExtra(x, y, W, H);
          return true;
        }
      }
    }
  }
  return false;
}

function extraLife(board, ctx) {
  const { top } = towerTop(board);
  const span = Math.max(0, board.platformWidth - 2);
  const x = Math.round((ctx.rand() - 0.5) * span * 2) / 2;
  const heart = board.addHeartExtra(x, top + 2.5);
  let touched = false;
  const off = board.on('sensor', (fixture, other) => {
    if (fixture.getBody() === heart.body && other.getUserData()?.piece) touched = true;
  });
  board.effects.push({
    update(b) {
      if (!b.extras.includes(heart)) return off(), false;
      if (!touched) return true;
      off();
      b.removeExtra(heart);
      ctx.onLife();
      return false;
    },
  });
  return true;
}

function makeDynamic(piece) {
  if (piece.body.getType() !== 'dynamic') piece.body.setType('dynamic');
  piece.body.setAwake(true);
}

// Effect lasting until another piece touches `piece` (after a short grace),
// it rises `rise` blocks, or `duration` passes. Contacts only set a flag.
function contactEffect(board, piece, { rise, duration, onTick, onRelease }) {
  const y0 = piece.body.getPosition().y;
  let age = 0;
  let hit = false;
  const off = board.on('pieceContact', (pa, pb) => {
    if (age >= CONTACT_GRACE && (pa === piece || pb === piece)) hit = true;
  });
  board.effects.push({
    update(b, dt) {
      age += dt;
      if (piece.state === 'lost' || piece.state === 'removed') return off(), false;
      if (hit) {
        off();
        onRelease();
        return false;
      }
      if (age >= duration || piece.body.getPosition().y - y0 >= rise) {
        off();
        b.removePiece(piece, 'removed');
        return false;
      }
      onTick(b);
      return true;
    },
  });
}

function bubble(board) {
  const piece = board.lastPlaced;
  if (!piece) return false;
  piece.state = 'bubble';
  makeDynamic(piece);
  piece.body.setGravityScale(BUBBLE_GRAVITY);
  contactEffect(board, piece, {
    rise: BUBBLE_RISE,
    duration: BUBBLE_TIME,
    onTick: () => {},
    onRelease: () => {
      piece.state = 'placed';
      piece.body.setGravityScale(1);
    },
  });
  return true;
}

function ghosts(board, ctx) {
  const piece = board.lastPlaced;
  if (!piece) return false;
  piece.mods.ghosted = true;
  makeDynamic(piece);
  const dir = ctx.rand() < 0.5 ? -1 : 1;
  contactEffect(board, piece, {
    rise: GHOST_RISE,
    duration: GHOST_TIME,
    onTick: (b) => {
      const m = piece.body.getMass();
      const drift = dir * GHOST_DRIFT * Math.sin(b.time * 2) * m;
      piece.body.applyForceToCenter(Vec2(drift, m * GHOST_LIFT), true);
    },
    onRelease: () => {
      piece.mods.ghosted = false;
    },
  });
  return true;
}

function grass(board) {
  const last = board.lastPlaced;
  if (!last) return false;
  const c = last.body.getWorldCenter();
  const ids = [last.id];
  for (const p of board.pieces) {
    if (p === last || p.state !== 'placed') continue;
    const d = Vec2.distance(p.body.getWorldCenter(), c);
    if (d <= GRASS_RADIUS) ids.push(p.id);
  }
  board.fx.grass = { ids, until: board.time + GRASS_TIME };
  return true;
}
