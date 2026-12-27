// Procedural pixel-art assets: block tiles, sprites and backgrounds are drawn
// once into small offscreen canvases and scaled up with smoothing disabled.
import { COLORS } from '../game/pieces.js';

export const PPB = 8; // low-res pixels per block

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const tileCache = new Map();

// 8x8 bevelled brick tile; variants tint it for stone, ice and petrify.
export function tile(colorKey, variant = '') {
  const key = `${colorKey}|${variant}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const [base, light, dark] = COLORS[colorKey] || COLORS.X;
  const c = canvas(PPB, PPB);
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, PPB, PPB);
  g.fillStyle = light;
  g.fillRect(0, 0, PPB, 1);
  g.fillRect(0, 0, 1, PPB);
  g.fillStyle = dark;
  g.fillRect(0, PPB - 1, PPB, 1);
  g.fillRect(PPB - 1, 0, 1, PPB);
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillRect(1, 1, 2, 1);
  g.fillRect(1, 2, 1, 1);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(2, PPB - 2, PPB - 3, 1);
  if (colorKey === 'stone' || variant === 'stone') {
    g.fillStyle = 'rgba(30,30,40,0.55)';
    for (const [x, y] of [[3, 3], [4, 4], [4, 5], [5, 2], [2, 5]]) g.fillRect(x, y, 1, 1);
  }
  if (variant === 'ice') {
    g.fillStyle = 'rgba(170,230,255,0.55)';
    g.fillRect(0, 0, PPB, PPB);
    g.fillStyle = '#ffffff';
    for (const [x, y] of [[2, 2], [5, 4], [3, 6], [6, 1]]) g.fillRect(x, y, 1, 1);
  }
  if (variant === 'ivy') {
    g.fillStyle = '#2f9a3a';
    for (const [x, y] of [[0, 3], [1, 4], [2, 4], [3, 5], [5, 1], [6, 2], [7, 3], [4, 7]]) g.fillRect(x, y, 1, 1);
    g.fillStyle = '#7be07f';
    for (const [x, y] of [[1, 3], [6, 1], [4, 6]]) g.fillRect(x, y, 1, 1);
  }
  tileCache.set(key, c);
  return c;
}

// Sprites as strings: each character maps to a palette colour, '.' transparent.
function sprite(rows, palette) {
  const c = canvas(rows[0].length, rows.length);
  const g = c.getContext('2d');
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      g.fillStyle = palette[ch];
      g.fillRect(x, y, 1, 1);
    });
  });
  return c;
}

export const SPRITES = {};

export function initSprites() {
  if (SPRITES.wizard) return SPRITES;
  SPRITES.wizard = sprite(
    [
      '....pp....',
      '...pppp...',
      '..pppypp..',
      '.pppppppp.',
      'pppppppppp',
      '...ffff...',
      '...fefe...',
      '...ffff...',
      '..bbwwbb..',
      '.bbbwwbbb.',
      '.bbbwwbbbs',
      '.bbbbbbb.s',
      '.bbbbbbb.s',
      '..bb..bb.s',
    ],
    { p: '#5a3ec8', y: '#ffd84a', f: '#f1c27d', e: '#1b1b2a', b: '#3b2c8f', w: '#e8e8f0', s: '#a0703c' },
  );
  SPRITES.heart = sprite(
    ['.rr.rr.', 'rwrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...'],
    { r: '#e8434f', w: '#ffc4c8' },
  );
  SPRITES.heartEmpty = sprite(
    ['.kk.kk.', 'k..k..k', 'k.....k', '.k...k.', '..k.k..', '...k...'],
    { k: '#5a5a6e' },
  );
  SPRITES.balloon = sprite(
    ['.rrr.', 'rwrrr', 'rrrrr', 'rrrrr', '.rrr.', '..r..', '..l..', '..l..', '..l..'],
    { r: '#ff5d8f', w: '#ffd1e0', l: '#dddddd' },
  );
  SPRITES.ghost = sprite(
    ['.www.', 'wwwww', 'wkwkw', 'wwwww', 'wwwww', 'w.w.w'],
    { w: '#e9f0ff', k: '#20203a' },
  );
  SPRITES.chain = sprite(['.gg.', 'g..g', '.gg.'], { g: '#c9ccd6' });
  return SPRITES;
}

// Dithered night-sky background with stars and hills, sized to the view.
export function backgroundCanvas(w, h, seed = 1) {
  const c = canvas(w, h);
  const g = c.getContext('2d');
  const bands = ['#0d0b2a', '#16123d', '#211a52', '#2e2468', '#3d2f7d'];
  const bandH = Math.ceil(h / bands.length);
  bands.forEach((col, i) => {
    g.fillStyle = col;
    g.fillRect(0, i * bandH, w, bandH);
    if (i > 0) {
      // checkerboard dither between bands
      g.fillStyle = bands[i - 1];
      for (let x = 0; x < w; x += 2) {
        g.fillRect(x + ((i * bandH) % 2), i * bandH, 1, 1);
        g.fillRect(x + 1, i * bandH + 1, 1, 1);
      }
    }
  });
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < (w * h) / 90; i++) {
    g.fillStyle = rnd() > 0.8 ? '#fff6c8' : '#9aa4ff';
    g.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h * 0.8), 1, 1);
  }
  return c;
}
