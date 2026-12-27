// Draws a board snapshot (local board or a remote player's) into a canvas
// at low resolution; CSS scales it up with `image-rendering: pixelated`.
import { PPB, tile, frame, initSprites, SPRITES, drawText } from './pixel.js';
import { SHAPES, centeredCells } from '../game/pieces.js';
import { BLOCK_SKIN } from '../game/board.js';

// Mirrors SPAWN_GAP in game/board.js (pieces spawn this far above the tower top).
const SPAWN_ABOVE_TOWER = 9;

export class BoardView {
  // minWide/minTall: the view always shows at least this many blocks (zoomed
  // out), so the spawn point and a good part of the tower fit on any aspect ratio.
  constructor(canvas, { minWide = 20, minTall = 28 } = {}) {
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

    // Puzzle raises the terrain: draw the pillar from its current top (0 otherwise).
    this._platform(snap.platformWidth, snap.platformTop ?? 0);
    for (const e of snap.extras || []) this._extra(e);
    for (const p of snap.pieces) this._piece(p);
    for (const p of snap.pieces) this._pieceFx(p);
    if (overlay.grass && overlay.grass.length) this._grass(snap, overlay.grass);
    if (overlay.mist) this._mist(snap.height);
    if (overlay.dead) {
      g.fillStyle = 'rgba(0,0,0,0.65)';
      g.fillRect(0, 0, this.W, this.H);
    }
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
    const variant = p.mods?.ice ? 'ice' : p.mods?.ivy ? 'ivy' : '';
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
