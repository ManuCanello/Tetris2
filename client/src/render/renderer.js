// Draws a board snapshot (local board or a remote player's) into a canvas
// at low resolution; CSS scales it up with `image-rendering: pixelated`.
import { PPB, tile, initSprites, SPRITES, backgroundCanvas } from './pixel.js';
import { SHAPES, centeredCells } from '../game/pieces.js';

export class BoardView {
  // minWide/minTall: the view always shows at least this many blocks, so the
  // spawn point and the tower top fit together on any aspect ratio.
  constructor(canvas, { minWide = 14, minTall = 17 } = {}) {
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
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
      this.bg = backgroundCanvas(W, H * 2, 7);
    }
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
    g.imageSmoothingEnabled = false;
    const visible = this.H / PPB;
    const active = snap.pieces.find((p) => p.active);
    let target = Math.max(visible - 1.5, snap.height + visible * 0.55);
    if (active) target = Math.max(target, active.y + 3);
    this.camTop = this.camTop == null ? target : this.camTop + (target - this.camTop) * Math.min(1, dt * 4);

    // Parallax background
    const bgOff = Math.floor(((this.camTop * PPB * 0.25) % this.H) + this.H) % this.H;
    g.drawImage(this.bg, 0, this.H - bgOff, this.W, this.H, 0, 0, this.W, this.H);
    if (bgOff > 0) g.drawImage(this.bg, 0, 0, this.W, this.H, 0, 0, this.W, this.H);

    if (overlay.goalY != null) this._line(overlay.goalY, '#ffd84a', overlay.goalLabel);
    if (overlay.limitY != null) this._line(overlay.limitY, '#ff4d5e', overlay.limitLabel);

    this._platform(snap.platformWidth);
    for (const e of snap.extras || []) this._extra(e);
    for (const p of snap.pieces) this._piece(p);
    for (const p of snap.pieces) this._pieceFx(p);
    if (active) this._wizard(active);
    if (overlay.grass && overlay.grass.length) this._grass(snap, overlay.grass);
    if (overlay.mist) this._mist(snap.height);
    if (overlay.dead) {
      g.fillStyle = 'rgba(10,8,30,0.6)';
      g.fillRect(0, 0, this.W, this.H);
    }
  }

  _line(y, color, label) {
    const g = this.ctx;
    const py = Math.round(this.sy(y));
    if (py < -2 || py > this.H + 2) return;
    g.fillStyle = color;
    for (let x = 0; x < this.W; x += 4) g.fillRect(x, py, 2, 1);
    if (label) {
      g.font = '6px monospace';
      g.fillText(label, 2, py - 2);
    }
  }

  _platform(width) {
    const g = this.ctx;
    const st = tile('stone');
    const left = this.sx(-width / 2);
    const top = Math.round(this.sy(0));
    for (let i = 0; i < width; i++) g.drawImage(st, Math.round(left + i * PPB), top);
    // pillar fading into the abyss
    const pw = Math.max(2, width - 2);
    for (let row = 1; row < 6; row++) {
      g.globalAlpha = 1 - row / 6;
      for (let i = 0; i < pw; i++) g.drawImage(st, Math.round(this.sx(-pw / 2) + i * PPB), top + row * PPB);
    }
    g.globalAlpha = 1;
  }

  _extra(e) {
    const g = this.ctx;
    if (e.kind === 'platform') {
      const st = tile('stone');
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
    const t = tile(p.color, variant);
    const s = p.scale || 1;
    const size = PPB * s;
    g.save();
    g.translate(Math.round(this.sx(p.x)), Math.round(this.sy(p.y)));
    g.rotate(-p.a);
    for (const [cx, cy] of p.cells) {
      g.drawImage(t, Math.round(cx * size - size / 2), Math.round(-cy * size - size / 2), size, size);
    }
    g.restore();
  }

  _pieceFx(p) {
    const g = this.ctx;
    const x = this.sx(p.x);
    const y = this.sy(p.y);
    if (p.active && p.mods?.balloon) {
      const b = SPRITES.balloon;
      g.drawImage(b, Math.round(x - b.width / 2), Math.round(y - PPB * 2.2 - b.height + Math.sin(this.time * 3)));
    }
    if (p.active && p.mods?.noRotate) {
      const c = SPRITES.chain;
      for (let i = -1; i <= 1; i++) g.drawImage(c, Math.round(x + i * 5 - 2), Math.round(y - 1));
    }
    if (p.state === 'bubble') {
      g.strokeStyle = 'rgba(180,230,255,0.9)';
      g.beginPath();
      g.arc(Math.round(x), Math.round(y), PPB * 2.4 * (p.scale || 1), 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = 'rgba(180,230,255,0.15)';
      g.fill();
    }
    if (p.mods?.ghosted) {
      const gh = SPRITES.ghost;
      for (let i = 0; i < 3; i++) {
        const ang = this.time * 2 + (i * Math.PI * 2) / 3;
        g.drawImage(gh, Math.round(x + Math.cos(ang) * 14 - 2), Math.round(y + Math.sin(ang) * 8 - 10));
      }
    }
  }

  _wizard(active) {
    const w = SPRITES.wizard;
    const x = Math.round(this.sx(-this.blocksWide / 2 + 1.2));
    const y = Math.round(this.sy(active.y) - w.height / 2 + Math.sin(this.time * 2) * 2);
    const g = this.ctx;
    g.fillStyle = 'rgba(230,230,255,0.85)';
    g.fillRect(x - 2, y + w.height, w.width + 4, 2);
    g.fillRect(x, y + w.height + 2, w.width, 1);
    g.drawImage(w, x, y);
  }

  _mist(height) {
    const g = this.ctx;
    const bottom = Math.round(this.sy(height - 3));
    if (bottom <= 0) return;
    g.fillStyle = 'rgba(200,205,225,0.92)';
    g.fillRect(0, 0, this.W, bottom);
    g.fillStyle = 'rgba(160,165,190,0.9)';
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
      g.translate(Math.round(this.sx(p.x)), Math.round(this.sy(p.y)));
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
