// Draws a board snapshot (local board or a remote player's) into a canvas
// at low resolution; CSS scales it up with `image-rendering: pixelated`.
import { PPB, NES, tile, frame, initSprites, SPRITES, drawText } from './pixel.js';
import { SHAPES, centeredCells } from '../game/pieces.js';
import { BLOCK_SKIN } from '../game/board.js';
import { preClearRow, SPAWN_DELAY as CLASSIC_SPAWN_DELAY, CLEAR_DELAY } from '../game/classic.js';
import { classicWellLayout } from './classicLayout.js';

// Classic line-clear animation timeline (S50), seconds since the clear:
// whole rows flash white, then cells burst into fragments from the centre out
// (NES wipe), then the rows above fall into place before the next spawn.
const CLEAR_FLASH = 0.05;
const CLEAR_WIPE = 0.1;
const COLLAPSE_START = 0.16;
const COLLAPSE_END = CLASSIC_SPAWN_DELAY + CLEAR_DELAY;

// Mirrors SPAWN_GAP in game/board.js (pieces spawn this far above the tower top).
const SPAWN_ABOVE_TOWER = 9;

export class BoardView {
  // minWide/minTall: the view always shows at least this many blocks (zoomed
  // out), so the spawn point and a good part of the tower fit on any aspect ratio.
  // hudTop: CSS pixels the HUD covers at the top of a portrait (mobile) view;
  // the classic well starts below them so the HUD never hides its cells.
  // obstacles: optional CSS-pixel rects (relative to the canvas) the classic
  // well must stay clear of (HUD column, next piece); set by GameScreen (S49).
  constructor(canvas, { minWide = 20, minTall = 28, hudTop = 0 } = {}) {
    this.hudTop = hudTop;
    this.obstacles = null;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.minWide = minWide;
    this.minTall = minTall;
    this.blocksWide = minWide;
    this.camTop = null;
    this.time = 0;
    initSprites();
    this.resize();
  }

  resize() {
    const cw = this.canvas.clientWidth || 320;
    const ch = this.canvas.clientHeight || 480;
    this.blocksWide = Math.max(this.minWide, Math.ceil((this.minTall * cw) / ch));
    const W = this.blocksWide * PPB;
    const H = Math.max(PPB * 8, Math.round((W * ch) / cw));
    // Backing store at (about) device resolution: k device pixels per art pixel.
    // Tiles keep their pixel-art look (no smoothing) but positions and rotations
    // are no longer snapped to the coarse art grid, so moving pieces don't jitter.
    const dpr = globalThis.devicePixelRatio || 1;
    const k = Math.max(1, Math.round((cw * dpr) / W));
    if (this.canvas.width !== W * k || this.canvas.height !== H * k) {
      this.canvas.width = W * k;
      this.canvas.height = H * k;
    }
    this.k = k;
    this.W = W;
    this.H = H;
  }

  // world -> screen (low-res pixels)
  sx(x) {
    return this.W / 2 + x * PPB;
  }

  sy(y) {
    return (this.camTop - y) * PPB;
  }

  render(snap, overlay = {}, dt = 1 / 60) {
    this.time += dt;
    this.resize();
    const g = this.ctx;
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    g.imageSmoothingEnabled = false;
    if (snap?.classic) {
      this._classic(snap, overlay);
      return;
    }
    const visible = this.H / PPB;
    // The camera rises with the tower, never with the falling piece: its top edge
    // sits a little above the spawn point (tower top + SPAWN_GAP in board.js).
    const target = Math.max(visible - 1.5, snap.height + SPAWN_ABOVE_TOWER + 2.5);
    this.camTop = this.camTop == null ? target : this.camTop + (target - this.camTop) * Math.min(1, dt * 4);

    // NES well: plain black
    g.fillStyle = '#000';
    g.fillRect(0, 0, this.W, this.H);

    if (overlay.goalY != null) this._line(overlay.goalY, '#f8b800', overlay.goalLabel);
    if (overlay.countdown != null && overlay.goalY != null) this._countdown(overlay.countdown, overlay.goalY);
    if (overlay.limitY != null) this._line(overlay.limitY, '#d82800', overlay.limitLabel);

    // Base scenario polygons (S32, world coordinates, follow the terrain raise);
    // older snapshots without them fall back to the flat pillar.
    if (Array.isArray(snap.base) && snap.base.length) this._base(snap.base);
    else this._platform(snap.platformWidth, snap.platformTop ?? 0);
    for (const e of snap.extras || []) this._extra(e);
    for (const p of snap.pieces) this._piece(p);
    for (const p of snap.pieces) this._pieceFx(p);
    if (Array.isArray(overlay.breaks)) for (const b of overlay.breaks) this._break(b);
    if (overlay.grass && overlay.grass.length) this._grass(snap, overlay.grass);
    if (overlay.mist) this._mist(snap.height);
    if (overlay.dead) {
      g.fillStyle = 'rgba(0,0,0,0.65)';
      g.fillRect(0, 0, this.W, this.H);
    }
  }

  // Classic mode (S47): an NES-style 10x20 well, fixed (no camera follow), as
  // big as fits while clear of the HUD and next piece (S49), framed by the blue
  // stripe pattern. Drawn in backing-store pixels so the cell size is not
  // rounded to the coarse art grid.
  _classic(snap, overlay = {}) {
    const g = this.ctx;
    const cols = snap.cols || 10;
    const rows = snap.rows || 20;
    const BW = this.canvas.width;
    const BH = this.canvas.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000';
    g.fillRect(0, 0, BW, BH);
    const cw = this.canvas.clientWidth || 320;
    const s = BW / cw; // backing pixels per CSS pixel
    const L = classicWellLayout({
      width: BW, height: BH, cols, rows, margin: Math.round(4 * s),
      obstacles: this._classicObstacles().map((o) => ({ left: o.left * s, top: o.top * s, right: o.right * s, bottom: o.bottom * s })),
    });
    const c = L.cell;
    const { x: x0, y: y0, w: ww, h: wh, frame: b } = L;
    // Well rect with its frame in CSS px relative to the canvas (layout checks).
    this.classicWell = { left: (x0 - b) / s, top: (y0 - b) / s, right: (x0 + ww + b) / s, bottom: (y0 + wh + b) / s, cell: c / s };
    const k = this.k;
    // Stripe frame in art pixels (pattern at the art scale), then the white line.
    g.save();
    g.scale(k, k);
    g.fillStyle = g.createPattern(frame(), 'repeat');
    g.fillRect((x0 - b) / k, (y0 - b) / k, (ww + 2 * b) / k, (wh + 2 * b) / k);
    g.restore();
    g.fillStyle = '#fcfcfc';
    g.fillRect(x0 - k, y0 - k, ww + 2 * k, wh + 2 * k);
    g.fillStyle = '#000';
    g.fillRect(x0, y0, ww, wh);

    const clears = (Array.isArray(snap.clears) ? snap.clears : []).filter((cl) => Array.isArray(cl?.rows) && Array.isArray(cl.cells));
    // The newest clear still collapsing: stack rows are drawn at their pre-clear
    // height and fall into place between COLLAPSE_START and COLLAPSE_END.
    const cur = clears.filter((cl) => cl.age < COLLAPSE_END).pop();
    const p = cur ? Math.min(1, Math.max(0, (cur.age - COLLAPSE_START) / (COLLAPSE_END - COLLAPSE_START))) : 1;
    const fall = p * p; // accelerating, like gravity
    const rowY = (row) => y0 + (rows - 1 - row) * c;
    g.save();
    g.beginPath();
    g.rect(x0, y0, ww, wh);
    g.clip();
    const cell = (kind, col, row) => {
      if (col < 0 || col >= cols || row < 0 || row >= rows) return;
      g.drawImage(tile(NES[kind] ? kind : 'X'), x0 + col * c, Math.round(rowY(row)), c, c);
    };
    const grid = Array.isArray(snap.grid) ? snap.grid : [];
    grid.forEach((line, row) => {
      if (typeof line !== 'string') return;
      const pre = cur ? preClearRow(row, cur.rows) : row;
      const shown = pre + (row - pre) * fall;
      for (let col = 0; col < cols && col < line.length; col++) {
        if (line[col] !== '.' && shown < rows) cell(line[col], col, shown);
      }
    });
    // Cleared rows: white flash, then a blinking wipe from the centre outwards.
    for (const cl of clears) {
      cl.rows.forEach((row, i) => {
        const line = String(cl.cells[i] || '');
        for (let col = 0; col < cols; col++) {
          if (cl.age >= this._burstAt(col, cols)) continue;
          const white = cl.age < CLEAR_FLASH || Math.floor(cl.age / 0.03) % 2 === 0;
          if (white) {
            g.fillStyle = '#fcfcfc';
            g.fillRect(x0 + col * c, rowY(row), c, c);
          } else if (line[col] && line[col] !== '.') cell(line[col], col, row);
        }
      });
    }
    const a = snap.active;
    if (a && Array.isArray(a.cells)) for (const [col, row] of a.cells) cell(a.kind, col, row);
    g.restore();
    // Fragments fly out of the well (not clipped).
    for (const cl of clears) this._clearBurst(cl, { x0, y0, c, cols, rows });
    if (overlay.dead) {
      g.fillStyle = 'rgba(0,0,0,0.65)';
      g.fillRect(x0, y0, ww, wh);
    }
  }

  // CSS-pixel rects the classic well avoids: the ones GameScreen measured, or
  // the legacy hudTop band on portrait views.
  _classicObstacles() {
    if (Array.isArray(this.obstacles)) return this.obstacles;
    const cw = this.canvas.clientWidth || 320;
    const ch = this.canvas.clientHeight || 480;
    if (this.hudTop > 0 && ch > cw * 1.3) return [{ left: 0, top: 0, right: cw, bottom: this.hudTop }];
    return [];
  }

  // Seconds after a clear when the cell in `col` bursts (centre first, NES wipe).
  _burstAt(col, cols) {
    const half = (cols - 1) / 2;
    return CLEAR_FLASH + (Math.abs(col - half) / half) * CLEAR_WIPE;
  }

  // Line-clear burst (S50): every cleared cell breaks into 3x3 pixel fragments
  // that fly outwards and up, fall back under gravity, shrink and fade. Motion is
  // derived from the clear id and indices, so it is stable across frames.
  _clearBurst(cl, { x0, y0, c, cols, rows }) {
    const g = this.ctx;
    const n = 3;
    const fs = c / n;
    const id = Number(cl.id) || 0;
    const duration = cl.duration || 0.5;
    cl.rows.forEach((row, i) => {
      const line = String(cl.cells[i] || '');
      for (let col = 0; col < cols; col++) {
        const tb = this._burstAt(col, cols);
        const u = cl.age - tb;
        if (u < 0) continue;
        const life = Math.min(1, u / Math.max(0.05, duration - tb));
        if (life >= 1) continue;
        const kind = NES[line[col]] ? line[col] : 'X';
        const pal = NES[kind];
        g.globalAlpha = Math.max(0, 1 - life * life);
        for (let fi = 0; fi < n; fi++) {
          for (let fj = 0; fj < n; fj++) {
            const h = hash(id * 977 + row * 131 + col * 17 + fi * 5 + fj);
            const fx = col + (fi + 0.5) / n; // cells, from the well's left edge
            const fy = rows - 1 - row + (fj + 0.5) / n; // cells, from its top
            const vx = (fx - cols / 2) * 1.4 + (h - 0.5) * 8; // cells / s
            const vy = -(4 + hash(h * 977) * 7);
            const px = x0 + (fx + vx * u) * c;
            const py = y0 + (fy + vy * u + 20 * u * u) * c;
            const size = Math.max(1, Math.round(fs * (1 - 0.5 * life)));
            g.fillStyle = life < 0.25 ? '#fcfcfc' : pal[(fi + fj) % 3];
            g.fillRect(Math.round(px - size / 2), Math.round(py - size / 2), size, size);
          }
        }
      }
    });
    g.globalAlpha = 1;
  }

  _line(y, color, label) {
    const g = this.ctx;
    const py = Math.round(this.sy(y));
    if (py < -2 || py > this.H + 2) return;
    g.fillStyle = color;
    for (let x = 0; x < this.W; x += 4) g.fillRect(x, py, 2, 1);
    if (label) drawText(g, label, 2, py - 6, color);
  }

  // Big blinking 3-2-1 above the goal line while the tower holds it.
  _countdown(n, goalY) {
    const scale = 4;
    const text = String(n);
    const w = text.length * 4 * scale - scale;
    const x = Math.round(this.W / 2 - w / 2);
    const y = Math.max(2, Math.round(this.sy(goalY)) - 5 * scale - 6);
    const blink = Math.floor(this.time * 6) % 2 === 0;
    drawText(this.ctx, text, x + 1, y + 1, '#a81000', scale);
    drawText(this.ctx, text, x, y, blink ? '#fcfcfc' : '#f8b800', scale);
  }

  _platform(width, platformTop = 0) {
    const g = this.ctx;
    // Blue frame pedestal like the NES centre pillar, down to the bottom edge.
    const ft = frame();
    const left = Math.round(this.sx(-width / 2));
    const top = Math.round(this.sy(platformTop));
    for (let y = top; y < this.H; y += PPB) {
      for (let i = 0; i < width; i++) g.drawImage(ft, left + i * PPB, y);
    }
    g.fillStyle = '#fcfcfc';
    g.fillRect(left, top, width * PPB, 1);
    g.fillStyle = '#0000bc';
    g.fillRect(left - 1, top, 1, this.H - top);
    g.fillRect(left + width * PPB, top, 1, this.H - top);
  }

  // Each base part filled with the blue frame pattern and extended down to the
  // bottom edge (its flat bottom vertices are pushed below the screen).
  _base(polys) {
    const g = this.ctx;
    const ft = frame();
    const parts = polys.filter((p) => Array.isArray(p) && p.length >= 3);
    const ox = ((Math.round(this.sx(0)) % PPB) + PPB) % PPB;
    const oy = ((Math.round(this.sy(0)) % PPB) + PPB) % PPB;
    const align = (v, o) => v - ((((v - o) % PPB) + PPB) % PPB);
    for (const poly of parts) {
      const bottomY = Math.min(...poly.map(([, y]) => y));
      const pts = poly.map(([x, y]) => [Math.round(this.sx(x)), y <= bottomY + 1e-6 ? this.H + PPB : Math.round(this.sy(y))]);
      const left = Math.min(...pts.map(([x]) => x));
      const right = Math.max(...pts.map(([x]) => x));
      const top = Math.min(...pts.map(([, y]) => y));
      if (top > this.H) continue;
      g.save();
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.clip();
      // Tiles aligned to the world grid so neighbouring parts line up.
      for (let y = align(top, oy); y < this.H; y += PPB) {
        for (let x = align(left, ox); x < right; x += PPB) g.drawImage(ft, x, y);
      }
      g.restore();
    }
    // Outline: white top surfaces (and step risers), dark blue outer sides.
    for (const poly of parts) {
      const bottomY = Math.min(...poly.map(([, y]) => y));
      const minX = Math.min(...poly.map(([x]) => x));
      for (let i = 0; i < poly.length; i++) {
        const [x0, y0] = poly[i];
        const [x1, y1] = poly[(i + 1) % poly.length];
        if (y0 <= bottomY + 1e-6 && y1 <= bottomY + 1e-6) continue; // flat bottom
        if (Math.abs(x0 - x1) > 1e-6) {
          this._seg(x0, y0, x1, y1, '#fcfcfc');
          continue;
        }
        // Vertical side: the part below a neighbour's top at this x is hidden.
        const hi = Math.max(y0, y1);
        let cover = -Infinity;
        for (const other of parts) {
          if (other === poly) continue;
          for (const [vx, vy] of other) if (Math.abs(vx - x0) < 1e-6) cover = Math.max(cover, vy);
        }
        if (cover === -Infinity) this._side(x0, hi, x0 <= minX + 1e-6 ? -1 : 1);
        else if (hi > cover + 1e-6) this._seg(x0, hi, x0, cover, '#fcfcfc');
      }
    }
  }

  // 1-px line between two world points (low-res pixels).
  _seg(x0, y0, x1, y1, color) {
    const g = this.ctx;
    g.strokeStyle = color;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(this.sx(x0)) + 0.5, Math.round(this.sy(y0)) + 0.5);
    g.lineTo(Math.round(this.sx(x1)) + 0.5, Math.round(this.sy(y1)) + 0.5);
    g.stroke();
  }

  // Dark blue outer side from world y down to the bottom edge, outside the part.
  _side(x, y, dir) {
    const g = this.ctx;
    const px = Math.round(this.sx(x)) + (dir < 0 ? -1 : 0);
    const top = Math.round(this.sy(y));
    g.fillStyle = '#0000bc';
    g.fillRect(px, top, 1, Math.max(0, this.H - top));
  }

  _extra(e) {
    const g = this.ctx;
    if (e.kind === 'platform') {
      const st = frame();
      for (let i = 0; i < e.w; i++) {
        g.drawImage(st, Math.round(this.sx(e.x - e.w / 2 + i)), Math.round(this.sy(e.y + e.h / 2)));
      }
    } else if (e.kind === 'heart') {
      const bob = Math.sin(this.time * 4) * 1.5;
      const s = SPRITES.heart;
      g.drawImage(s, Math.round(this.sx(e.x) - s.width / 2), Math.round(this.sy(e.y) - s.height / 2 + bob));
    }
  }

  _piece(p) {
    const g = this.ctx;
    const variant = p.mods?.ice ? 'ice' : p.mods?.ivy || p.mods?.ivyGlued ? 'ivy' : '';
    // NES look: only the falling piece keeps its colour; landed ones turn white/grey.
    const color = p.active || p.color === 'stone' ? p.color : 'placed';
    const t = tile(color, variant);
    const s = p.scale || 1;
    const size = PPB * s;
    g.save();
    // Sub-pixel position/rotation (no rounding): smooth motion at device resolution.
    g.translate(this.sx(p.x), this.sy(p.y));
    g.rotate(-p.a);
    // Draw each block at its physical size (cell minus the collision skin) so
    // pieces resting against each other never look overlapped.
    const inner = PPB * (s - 2 * BLOCK_SKIN);
    for (const [cx, cy] of p.cells) {
      g.drawImage(t, cx * size - inner / 2, -cy * size - inner / 2, inner, inner);
    }
    g.restore();
  }

  _pieceFx(p) {
    const g = this.ctx;
    const x = this.sx(p.x);
    const y = this.sy(p.y);
    if (p.active && p.mods?.balloon) {
      const b = SPRITES.balloon;
      g.drawImage(b, x - b.width / 2, y - PPB * 2.2 - b.height + Math.sin(this.time * 3));
    }
    if (p.active && p.mods?.noRotate) {
      const c = SPRITES.chain;
      for (let i = -1; i <= 1; i++) g.drawImage(c, x + i * 5 - 2, y - 1);
    }
    if (p.state === 'bubble') {
      g.strokeStyle = 'rgba(180,230,255,0.9)';
      g.beginPath();
      g.arc(x, y, PPB * 2.4 * (p.scale || 1), 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = 'rgba(180,230,255,0.15)';
      g.fill();
    }
    if (p.mods?.ghosted) {
      const gh = SPRITES.ghost;
      for (let i = 0; i < 3; i++) {
        const ang = this.time * 2 + (i * Math.PI * 2) / 3;
        g.drawImage(gh, x + Math.cos(ang) * 14 - 2, y + Math.sin(ang) * 8 - 10);
      }
    }
  }

  // Puzzle limit break (S40): each block of a removed piece bursts into 2x2-pixel
  // fragments that fly out, fall under gravity and fade over the break duration.
  // Fragment motion is derived from the piece id and indices, so it is stable
  // across frames without any per-view state.
  _break(b) {
    if (!Array.isArray(b?.cells) || !b.duration) return;
    const g = this.ctx;
    const t = Math.max(0, b.age || 0);
    const life = Math.min(1, t / b.duration);
    const [base, light, dark] = NES[b.color] || NES.X;
    const palette = [base, light, dark, base];
    const size = PPB * (b.size || 1);
    const n = 4; // fragments per side of a block
    const frag = size / n;
    const ang = b.angle || 0;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const id = Number(b.id) || 0;
    const cx0 = b.cells.reduce((s, [x]) => s + x, 0) / b.cells.length;
    g.save();
    g.globalAlpha = Math.max(0, 1 - life * life);
    b.cells.forEach(([wx, wy], ci) => {
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const h = hash(id * 131 + ci * 17 + i * 5 + j);
          // Fragment offset inside the block (world units), rotated with the piece.
          const lx = ((i + 0.5) / n - 0.5) * (b.size || 1);
          const ly = (0.5 - (j + 0.5) / n) * (b.size || 1);
          const ox = wx + lx * ca - ly * sa;
          const oy = wy + lx * sa + ly * ca;
          // Burst outward from the piece centre, upward kick, gravity pulls down.
          const vx = (ox - cx0) * 2.2 + (h - 0.5) * 5;
          const vy = 3 + hash(h * 977) * 5;
          const x = ox + vx * t;
          const y = oy + vy * t - 14 * t * t;
          const shrink = 1 - 0.5 * life;
          const s = Math.max(1, frag * shrink);
          g.fillStyle = palette[(i + j + ci) % palette.length];
          g.fillRect(Math.round(this.sx(x) - s / 2), Math.round(this.sy(y) - s / 2), Math.round(s), Math.round(s));
        }
      }
    });
    g.restore();
  }

  _mist(height) {
    const g = this.ctx;
    const bottom = Math.round(this.sy(height - 3));
    if (bottom <= 0) return;
    g.fillStyle = 'rgba(188,188,188,0.95)';
    g.fillRect(0, 0, this.W, bottom);
    g.fillStyle = 'rgba(124,124,124,0.95)';
    for (let x = 0; x < this.W; x += 2) {
      const wave = Math.round(Math.sin(x * 0.3 + this.time * 2) * 2);
      g.fillRect(x, bottom + wave, 2, 3);
    }
  }

  _grass(snap, ids) {
    const g = this.ctx;
    for (const p of snap.pieces) {
      if (!ids.includes(p.id)) continue;
      const s = (p.scale || 1) * PPB;
      g.save();
      g.translate(this.sx(p.x), this.sy(p.y));
      g.rotate(-p.a);
      for (const [cx, cy] of p.cells) {
        const bx = cx * s - s / 2;
        const by = -cy * s - s / 2;
        for (let i = 0; i < 26; i++) {
          const hx = ((p.id * 31 + i * 17 + Math.round(cx * 7)) % 10) - 1;
          const hy = ((p.id * 13 + i * 29 + Math.round(cy * 11)) % 10) - 1;
          g.fillStyle = i % 3 === 0 ? '#7be07f' : i % 3 === 1 ? '#2f9a3a' : '#1f6b2a';
          g.fillRect(Math.round(bx + hx), Math.round(by + hy), 2, 2);
        }
      }
      g.restore();
    }
  }
}

// Deterministic pseudo-random value in [0, 1) for an integer-ish seed.
function hash(n) {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// Small preview of a tetromino kind (next piece box).
export function drawPreview(canvas, kind) {
  const g = canvas.getContext('2d');
  canvas.width = PPB * 5;
  canvas.height = PPB * 5;
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (!kind || !SHAPES[kind]) return;
  const t = tile(kind);
  for (const [x, y] of centeredCells(SHAPES[kind])) {
    g.drawImage(t, Math.round(canvas.width / 2 + x * PPB - PPB / 2), Math.round(canvas.height / 2 - y * PPB - PPB / 2));
  }
}
