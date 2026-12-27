// Tetromino definitions in grid cells (x right, y up).

export const KINDS = ['I', 'O', 'T', 'L', 'J', 'S', 'Z'];

export const SHAPES = {
  I: [[0, 0], [1, 0], [2, 0], [3, 0]],
  O: [[0, 0], [1, 0], [0, 1], [1, 1]],
  T: [[0, 1], [1, 1], [2, 1], [1, 0]],
  L: [[0, 0], [0, 1], [0, 2], [1, 0]],
  J: [[1, 0], [1, 1], [1, 2], [0, 0]],
  S: [[0, 0], [1, 0], [1, 1], [2, 1]],
  Z: [[0, 1], [1, 1], [1, 0], [2, 0]],
};

// Pixel-art palette per kind: base, light edge, dark edge.
export const COLORS = {
  I: ['#3ec5e8', '#a6f0ff', '#1a6f8f'],
  O: ['#f2c94c', '#fff1a8', '#9a7414'],
  T: ['#a65fe0', '#dcb2ff', '#5a2a86'],
  L: ['#f2994a', '#ffd0a3', '#94501a'],
  J: ['#4a6ff2', '#a9bcff', '#22358f'],
  S: ['#5fd068', '#b8f5bc', '#2a7a32'],
  Z: ['#e8505b', '#ffaab0', '#8a1f28'],
  X: ['#c0c6d0', '#ffffff', '#5a6170'], // mystery shapes
  stone: ['#8a8f99', '#c7ccd4', '#4a4e57'],
};

// Odd shapes used by the Mystery dark spell (pentominoes and friends).
export const MYSTERY_SHAPES = [
  [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]], // big T
  [[0, 0], [0, 1], [1, 1], [2, 1], [2, 0]], // U
  [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]], // W
  [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]], // plus
  [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]], // long I
  [[0, 0], [1, 1]], // diagonal pair (touches only at a corner)
  [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2]], // big V
  [[0, 0]], // single block
];

export function cellsOf(kind) {
  return SHAPES[kind].map(([x, y]) => [x, y]);
}

// Cells relative to the bounding-box centre, so rotating by 90° around the
// body origin keeps edges on the half-block grid.
export function centeredCells(cells) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of cells) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return cells.map(([x, y]) => [x - cx, y - cy]);
}
