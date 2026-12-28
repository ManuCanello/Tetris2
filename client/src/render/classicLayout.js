// Classic well geometry (S49): the 10x20 well as big as fits the canvas while
// staying clear of the HUD column (top-left) and the next piece (top-right).
// Pure: all values in one pixel unit (CSS or backing pixels).
//
// Candidate areas start at the top of the canvas or just below an obstacle;
// obstacles reaching below that start narrow the area from their side (left
// half: HUD column; right half: next piece, mobile rivals column). The area
// giving the bigger cell wins, so landscape (desktop) wells sit between the HUD
// and the next piece at full height and portrait (mobile) wells below the HUD.
// The frame around the well is half a cell thick on each side. bottomGap keeps
// free space under the well frame at the bottom edge (L76).
export function classicWellLayout({ width, height: fullHeight, cols = 10, rows = 20, obstacles = [], margin = 4, bottomGap = 0 }) {
  const height = fullHeight - bottomGap;
  const obs = obstacles.filter((o) => o && o.right > o.left && o.bottom > o.top);
  const areas = [0, ...obs.map((o) => o.bottom)].filter((top) => top < height).map((top) => {
    let left = 0;
    let right = width;
    for (const o of obs) {
      if (o.bottom <= top || o.top >= height || o.right <= 0 || o.left >= width) continue;
      if ((o.left + o.right) / 2 < width / 2) left = Math.max(left, o.right);
      else right = Math.min(right, o.left);
    }
    return { left, top, right, bottom: height };
  });
  let best = null;
  for (const a of areas) {
    const aw = a.right - a.left - 2 * margin;
    const ah = a.bottom - a.top - 2 * margin;
    const cell = Math.max(1, Math.floor(Math.min(aw / (cols + 1), ah / (rows + 1))));
    if (!best || cell > best.cell) best = { cell, a };
  }
  const { cell, a } = best;
  const w = cols * cell;
  const h = rows * cell;
  return {
    cell,
    w,
    h,
    x: Math.round((a.left + a.right - w) / 2),
    y: Math.round((a.top + a.bottom - h) / 2),
    frame: Math.max(1, Math.round(cell / 2)),
  };
}
