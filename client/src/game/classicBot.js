// Classic mode bot (S47): picks the rotation and column of each piece with the
// standard grid heuristics (aggregate height, holes, bumpiness, cleared lines),
// then plays it like a person: one rotate/move per reaction step, with the same
// reaction delays per level as the physics bot.
import { REACTION } from './bot.js';
import { COLS, ROWS, rotatedCells } from './classic.js';

// Well-known weights for this feature set (Yiyuan Lee's tuned values).
export const CLASSIC_WEIGHTS = { height: -0.510066, lines: 0.760666, holes: -0.35663, bumpiness: -0.184483 };
const EASY_ERROR_CHANCE = 0.2;

// Score of a stack (grid rows top-down, truthy = filled) after `lines` clears.
export function evaluateGrid(grid, lines, w = CLASSIC_WEIGHTS) {
  const heights = Array(COLS).fill(0);
  let holes = 0;
  for (let c = 0; c < COLS; c++) {
    let seen = false;
    for (let r = 0; r < ROWS; r++) {
      if (grid[r][c]) {
        if (!seen) heights[c] = ROWS - r;
        seen = true;
      } else if (seen) holes++;
    }
  }
  let bumpiness = 0;
  for (let c = 0; c < COLS - 1; c++) bumpiness += Math.abs(heights[c] - heights[c + 1]);
  const height = heights.reduce((s, h) => s + h, 0);
  return w.height * height + w.lines * lines + w.holes * holes + w.bumpiness * bumpiness;
}

// Every distinct placement of the board's active piece, best first:
// [{rot, x, score}] with x the box column (as in board.active.x).
export function rankPlacements(board) {
  const a = board.active;
  if (!a) return [];
  const out = [];
  const seen = new Set();
  for (let rot = 0; rot < 4; rot++) {
    const cells = rotatedCells(a.kind, rot);
    const key = cells.map(([x, y]) => `${x},${y}`).sort().join(';');
    if (seen.has(key)) continue; // O (and symmetric states) only once
    seen.add(key);
    for (let x = -3; x < COLS; x++) {
      if (!board._fits(a.kind, rot, x, a.y)) continue;
      let y = a.y;
      while (board._fits(a.kind, rot, x, y + 1)) y++;
      const grid = board.grid.map((row) => row.slice());
      let above = false;
      for (const [cx, cy] of cells) {
        if (y + cy < 0) above = true;
        else grid[y + cy][x + cx] = a.kind;
      }
      const kept = grid.filter((row) => !row.every(Boolean));
      const lines = ROWS - kept.length;
      while (kept.length < ROWS) kept.unshift(Array(COLS).fill(null));
      out.push({ rot, x, score: evaluateGrid(kept, lines) - (above ? 1000 : 0) });
    }
  }
  return out.sort((p, q) => q.score - p.score);
}

export class ClassicBot {
  constructor(board, { level = 'normal', rand = Math.random } = {}) {
    this.board = board;
    this.level = REACTION[level] ? level : 'normal';
    this.delay = REACTION[this.level];
    this.rand = rand;
    this.timer = 0;
    this.planFor = null;
    this.target = null;
  }

  _plan() {
    const list = rankPlacements(this.board);
    let pick = list[0] ?? null;
    if (this.level === 'easy' && list.length > 1 && this.rand() < EASY_ERROR_CHANCE) {
      pick = list[1 + Math.floor(this.rand() * Math.min(3, list.length - 1))];
    }
    this.target = pick;
  }

  update(dt) {
    const b = this.board;
    const a = b.active;
    if (!a || b.frozen) return;
    if (this.planFor !== a.id) {
      this.planFor = a.id;
      this.timer = 0;
      b.setSoftDrop(false);
      this._plan();
    }
    this.timer += dt;
    if (this.timer < this.delay - 1e-9) return;
    this.timer = 0;
    const t = this.target;
    if (!t) return;
    if (a.rot !== t.rot) {
      const ok = b.rotate((t.rot - a.rot + 4) % 4 === 3 ? -1 : 1);
      if (!ok) this.target = { ...t, rot: a.rot }; // blocked: keep this rotation
      return;
    }
    if (a.x !== t.x) {
      if (!b.move(Math.sign(t.x - a.x))) this.target = { ...t, x: a.x }; // blocked: drop here
      return;
    }
    // Aligned: everyone but easy bots soft-drops.
    if (this.level !== 'easy') b.setSoftDrop(true);
  }
}
