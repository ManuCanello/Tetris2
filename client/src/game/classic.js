// Classic mode (S47): plain grid Tetris, no physics. A 10x20 well, the 7
// tetrominoes in the same seeded 7-bag order as the physics Board (so online
// players of a room get the same pieces from the match seed), simple wall kicks,
// soft drop, line clears with NES scoring and gravity that speeds up per level.
//
// The public surface mirrors the physics Board where Match, GameScreen, the
// renderer and the sound module use it: step(dt), move(dir), rotate(dir),
// setSoftDrop(on), snapshot(), getTowerHeight(), isSettled(), frozen, active,
// nextKind and on(evt) with 'spawn', 'landed', 'lines' and 'topout'.
//
// Public coordinates (snapshot cells, snapshot grid, load()) are y-up like the
// physics world: row 0 is the bottom row. Internally rows run top-down.
import { KINDS } from './pieces.js';
import { mulberry32, createBag } from '../../../shared/rng.js';

export const COLS = 10;
export const ROWS = 20;
export const DT = 1 / 60;
// NES points for 1/2/3/4 lines, multiplied by (level + 1) (S47.2).
export const LINE_POINTS = [0, 40, 100, 300, 1200];
export const LINES_PER_LEVEL = 10;
export const SOFT_DROP_INTERVAL = 1 / 30; // seconds per row while soft dropping
export const SPAWN_DELAY = 0.1; // seconds between a lock and the next spawn
// NES line clear (S55): the cleared rows are erased from the centre outwards,
// two columns per step (4 frames each), in 5 steps; then the stack drops.
export const CLEAR_STEP = 4 / 60;
export const CLEAR_STEPS = 5;
export const CLEAR_ERASE = CLEAR_STEPS * CLEAR_STEP;
// Like the NES line-clear delay, the next spawn waits this much longer so the
// erase finishes before the next piece appears. The collapse itself is applied
// at once (scoring and bots see the final grid); the renderer shows the rows at
// their pre-clear height until the erase ends, from snapshot.clears.
export const CLEAR_DELAY = CLEAR_ERASE;
// Lifetime of a clear entry in snapshot.clears: until the next spawn.
export const CLEAR_ANIM = CLEAR_DELAY + SPAWN_DELAY;

// Columns of a cleared row already erased `age` seconds after the clear (S55):
// the centre pair at once, then one more pair on each side every CLEAR_STEP.
export function erasedColumns(age, cols = COLS) {
  if (!(age >= 0)) return [];
  const pairs = Math.min(CLEAR_STEPS, Math.floor(age / CLEAR_STEP + 1e-9) + 1);
  const half = cols / 2;
  const out = [];
  for (let c = 0; c < cols; c++) {
    const d = c < half ? half - 1 - c : c - half; // 0 for the centre pair
    if (d < pairs) out.push(c);
  }
  return out;
}
// NES frames per row (60 fps) by level; 29+ is the "kill screen" speed.
const NES_FRAMES = [48, 43, 38, 33, 28, 23, 18, 13, 8, 6, 5, 5, 5, 4, 4, 4, 3, 3, 3,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1];

// Seconds per row of gravity at `level` (S47.1).
export function fallInterval(level) {
  const lv = Math.max(0, Math.floor(level));
  return NES_FRAMES[Math.min(lv, NES_FRAMES.length - 1)] / 60;
}

// Rotation boxes (x right, y down inside an n x n box), spawn orientation.
const BOXES = {
  I: { n: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] },
  O: { n: 2, cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
  T: { n: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] },
  L: { n: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] },
  J: { n: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] },
  S: { n: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
  Z: { n: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
};

// Simple wall kicks tried in order after a blocked rotation: in place, one or
// two columns sideways, then one row up.
const KICKS = [[0, 0], [1, 0], [-1, 0], [2, 0], [-2, 0], [0, -1]];

// Box cells of `kind` after `rot` clockwise quarter turns (0..3).
export function rotatedCells(kind, rot) {
  const { n, cells } = BOXES[kind];
  let out = cells.map(([x, y]) => [x, y]);
  const r = ((rot % 4) + 4) % 4;
  if (kind === 'O') return out;
  for (let i = 0; i < r; i++) out = out.map(([x, y]) => [n - 1 - y, x]);
  return out;
}

// Row index (y-up) of a cell before the collapse of `clearedRows` (y-up rows of
// the pre-clear grid), given its row index after it. Renderer collapse animation.
export function preClearRow(row, clearedRows) {
  let p = row;
  for (const y of [...clearedRows].sort((a, b) => a - b)) if (y <= p) p++;
  return p;
}

export class ClassicBoard {
  // draw: optional piece generator (tests, scripted puzzles); defaults to the
  // shared seeded 7-bag, identical to the physics Board's sequence.
  constructor({ seed = 1, draw } = {}) {
    this.classic = true;
    this.cols = COLS;
    this.rows = ROWS;
    this.grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null)); // [row from top][col]
    this.draw = draw || createBag(KINDS, mulberry32(seed));
    this.nextKind = this.draw();
    this.active = null; // {kind, rot, x, y} box origin, y down
    this.score = 0;
    this.lines = 0;
    this.level = 0;
    this.frozen = false;
    this.toppedOut = false;
    this.softDrop = false;
    this.fallTimer = 0;
    this.spawnTimer = 0;
    this.acc = 0;
    this.time = 0;
    this.pieceCount = 0;
    this.clears = []; // recent line clears {id, rows, cells, age} (S50)
    this.clearCount = 0;
    this.listeners = {};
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
    this.acc = Math.min(this.acc + dt, DT * 8);
    while (this.acc >= DT - 1e-9) {
      this.acc -= DT;
      this._tick();
    }
  }

  _tick() {
    // Clear animations age even on a frozen (topped out / finished) board.
    if (this.clears.length) {
      for (const c of this.clears) c.age += DT;
      this.clears = this.clears.filter((c) => c.age < CLEAR_ANIM - 1e-9);
    }
    if (this.frozen) return;
    this.time += DT;
    if (!this.active) {
      this.spawnTimer -= DT;
      if (this.spawnTimer <= 1e-9) this.spawn();
      return;
    }
    this.fallTimer += DT;
    const interval = this.softDrop ? Math.min(SOFT_DROP_INTERVAL, this.fallInterval()) : this.fallInterval();
    if (this.fallTimer < interval - 1e-9) return;
    this.fallTimer = 0;
    // NES style: a piece that cannot fall on a gravity tick locks at once.
    if (!this._shift(0, 1)) this._lock();
  }

  fallInterval() {
    return fallInterval(this.level);
  }

  spawn() {
    if (this.frozen) return null;
    const kind = this.nextKind;
    this.nextKind = this.draw();
    const { n } = BOXES[kind];
    // Centred; the I's flat row and the others' bottom row start on the top row.
    const piece = { id: ++this.pieceCount, kind, rot: 0, x: Math.floor((COLS - n) / 2), y: kind === 'I' ? -1 : 0 };
    this.fallTimer = 0;
    if (!this._fits(piece.kind, piece.rot, piece.x, piece.y)) {
      this._topOut();
      return null;
    }
    this.active = piece;
    this.emit('spawn', piece);
    return piece;
  }

  _topOut() {
    if (this.toppedOut) return;
    this.toppedOut = true;
    this.active = null;
    this.frozen = true;
    this.emit('topout');
  }

  // Cells of a piece placement in grid coordinates (col, row from top).
  _cells(kind, rot, x, y) {
    return rotatedCells(kind, rot).map(([cx, cy]) => [x + cx, y + cy]);
  }

  // Inside the walls and floor and not overlapping the stack. Rows above the
  // well (row < 0) are allowed, so rotations near the top are not blocked.
  _fits(kind, rot, x, y) {
    for (const [c, r] of this._cells(kind, rot, x, y)) {
      if (c < 0 || c >= COLS || r >= ROWS) return false;
      if (r >= 0 && this.grid[r][c]) return false;
    }
    return true;
  }

  _shift(dx, dy) {
    const a = this.active;
    if (!a || !this._fits(a.kind, a.rot, a.x + dx, a.y + dy)) return false;
    a.x += dx;
    a.y += dy;
    return true;
  }

  _lock() {
    const a = this.active;
    if (!a) return;
    this.active = null;
    let above = false;
    for (const [c, r] of this._cells(a.kind, a.rot, a.x, a.y)) {
      if (r < 0) above = true;
      else this.grid[r][c] = a.kind;
    }
    const full = [];
    for (let r = 0; r < ROWS; r++) if (this.grid[r].every(Boolean)) full.push(r);
    if (full.length) {
      // Rows y-up ascending with their cells, before they are removed (S50).
      const rows = full.map((r) => ROWS - 1 - r).reverse();
      const cells = full.map((r) => this.grid[r].map((k) => k || '.').join('')).reverse();
      this.clears.push({ id: ++this.clearCount, rows, cells, age: 0, tetris: full.length === 4 });
      this.grid = this.grid.filter((_, r) => !full.includes(r));
      while (this.grid.length < ROWS) this.grid.unshift(Array(COLS).fill(null));
      // Points use the level the lines were cleared on (NES).
      this.score += LINE_POINTS[full.length] * (this.level + 1);
      this.lines += full.length;
      this.level = Math.floor(this.lines / LINES_PER_LEVEL);
    }
    this.spawnTimer = SPAWN_DELAY + (full.length ? CLEAR_DELAY : 0);
    this.emit('landed', a);
    if (full.length) this.emit('lines', full.length);
    // Locking partly above the well also ends the game.
    if (above) this._topOut();
  }

  // ---- controls ---------------------------------------------------------

  move(dir) {
    if (this.frozen) return false;
    return this._shift(Math.sign(dir), 0);
  }

  rotate(dir = 1) {
    const a = this.active;
    if (!a || this.frozen) return false;
    const rot = (a.rot + (dir < 0 ? 3 : 1)) % 4;
    for (const [kx, ky] of KICKS) {
      if (this._fits(a.kind, rot, a.x + kx, a.y + ky)) {
        a.rot = rot;
        a.x += kx;
        a.y += ky;
        return true;
      }
    }
    return false;
  }

  setSoftDrop(on) {
    this.softDrop = !!on;
  }

  // Drop the active piece to the bottom and lock it (bots and tests).
  hardDrop() {
    if (!this.active || this.frozen) return false;
    while (this._shift(0, 1));
    this._lock();
    return true;
  }

  // ---- queries ----------------------------------------------------------

  // Filled rows from the bottom up to the highest filled cell.
  getTowerHeight() {
    for (let r = 0; r < ROWS; r++) if (this.grid[r].some(Boolean)) return ROWS - r;
    return 0;
  }

  isSettled() {
    return true;
  }

  // Ghost piece (S56): cells (col, row y-up) where the active piece would land
  // on a hard drop; [] without an active piece.
  ghostCells() {
    const a = this.active;
    if (!a) return [];
    let y = a.y;
    while (this._fits(a.kind, a.rot, a.x, y + 1)) y++;
    return this._cells(a.kind, a.rot, a.x, y).map(([c, r]) => [c, ROWS - 1 - r]);
  }

  // Replace the stack with `rows` (strings, row 0 = bottom, '.' = empty, any
  // other character = a filled cell of that kind). Scripted setups and tests.
  load(rows) {
    this.grid = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    rows.slice(0, ROWS).forEach((line, i) => {
      for (let c = 0; c < COLS; c++) {
        const ch = line[c];
        if (ch && ch !== '.') this.grid[ROWS - 1 - i][c] = ch;
      }
    });
  }

  // Plain JSON (local, bot and remote boards render the same way).
  snapshot() {
    const a = this.active;
    return {
      classic: true,
      cols: COLS,
      rows: ROWS,
      // grid[0] is the bottom row; '.' empty, otherwise the kind letter.
      grid: this.grid.map((row) => row.map((k) => k || '.').join('')).reverse(),
      active: a
        ? { kind: a.kind, cells: this._cells(a.kind, a.rot, a.x, a.y).map(([c, r]) => [c, ROWS - 1 - r]) }
        : null,
      ghost: a ? { kind: a.kind, cells: this.ghostCells() } : null,
      nextKind: this.nextKind,
      score: this.score,
      lines: this.lines,
      level: this.level,
      height: this.getTowerHeight(),
      toppedOut: this.toppedOut,
      // Line clears still animating (S50): rows y-up before the collapse.
      clears: this.clears.map((c) => ({
        id: c.id, rows: c.rows.slice(), cells: c.cells.slice(), age: Math.round(c.age * 1000) / 1000, duration: CLEAR_ANIM,
        erase: CLEAR_ERASE, tetris: !!c.tetris,
      })),
    };
  }
}
