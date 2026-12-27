// Procedural NES-style pixel assets. Tiles are drawn once into tiny offscreen
// canvases and scaled up with smoothing disabled.
//
// Look (user reference: NES Tetris 2P): black wells, blue diagonal-stripe
// frames, the falling piece in colour and placed pieces turning white/grey.

export const PPB = 8; // low-res pixels per block

// NES-like palette per kind: base, highlight, shadow.
export const NES = {
  I: ['#3cbcfc', '#bcf0fc', '#0078f8'],
  O: ['#f8b800', '#fce0a8', '#ac7c00'],
  T: ['#f878f8', '#f8b8f8', '#a8007c'],
  L: ['#f87858', '#fcd8a8', '#a81000'],
  J: ['#6888fc', '#b8b8f8', '#0000bc'],
  S: ['#58d854', '#b8f8b8', '#00a800'],
  Z: ['#00a8a8', '#00fcfc', '#005858'], // teal like the reference S/Z piece
  X: ['#d800cc', '#f8a4c0', '#7c0060'], // mystery shapes
  placed: ['#bcbcbc', '#fcfcfc', '#7c7c7c'],
  stone: ['#7c7c7c', '#bcbcbc', '#383838'],
};

export const FRAME = { light: '#3cbcfc', mid: '#0078f8', dark: '#0000bc', white: '#fcfcfc' };

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const tileCache = new Map();

// 8x8 NES brick: 1px black seam at right/bottom, white corner shine.
export function tile(colorKey, variant = '') {
  const key = `${colorKey}|${variant}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const [base, light, dark] = NES[colorKey] || NES.X;
  const c = canvas(PPB, PPB);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, PPB, PPB);
  g.fillStyle = base;
  g.fillRect(0, 0, PPB - 1, PPB - 1);
  g.fillStyle = dark;
  g.fillRect(1, PPB - 2, PPB - 2, 1);
  g.fillRect(PPB - 2, 1, 1, PPB - 2);
  g.fillStyle = light;
  g.fillRect(1, 1, 2, 1);
  g.fillRect(1, 2, 1, 1);
  g.fillStyle = '#fcfcfc';
  g.fillRect(1, 1, 1, 1);
  if (colorKey === 'stone') {
    g.fillStyle = '#383838';
    for (const [x, y] of [[3, 2], [4, 3], [4, 4], [3, 5], [5, 4]]) g.fillRect(x, y, 1, 1);
  }
  if (variant === 'ice') {
    g.fillStyle = 'rgba(60,188,252,0.55)';
    g.fillRect(0, 0, PPB - 1, PPB - 1);
    g.fillStyle = '#fcfcfc';
    for (const [x, y] of [[2, 3], [5, 2], [4, 5]]) g.fillRect(x, y, 1, 1);
  }
  if (variant === 'ivy') {
    g.fillStyle = '#00a800';
    for (const [x, y] of [[0, 3], [1, 4], [2, 4], [3, 5], [5, 1], [6, 2], [4, 6]]) g.fillRect(x, y, 1, 1);
    g.fillStyle = '#58d854';
    for (const [x, y] of [[1, 3], [5, 0], [4, 5]]) g.fillRect(x, y, 1, 1);
  }
  tileCache.set(key, c);
  return c;
}

// Blue frame tile with the diagonal "rope" stripes of the NES border.
let frameTile = null;
export function frame() {
  if (frameTile) return frameTile;
  const c = canvas(PPB, PPB);
  const g = c.getContext('2d');
  g.fillStyle = FRAME.light;
  g.fillRect(0, 0, PPB, PPB);
  g.fillStyle = FRAME.mid;
  for (let i = 0; i < PPB; i++) {
    g.fillRect((i + 0) % PPB, i, 2, 1);
    g.fillRect((i + 4) % PPB, i, 2, 1);
  }
  frameTile = c;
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
  if (SPRITES.heart) return SPRITES;
  SPRITES.heart = sprite(
    ['.rr.rr.', 'rwrrrrr', 'rrrrrrr', '.rrrrr.', '..rrr..', '...r...'],
    { r: '#f83800', w: '#fcfcfc' },
  );
  SPRITES.balloon = sprite(
    ['.rrr.', 'rwrrr', 'rrrrr', 'rrrrr', '.rrr.', '..r..', '..l..', '..l..', '..l..'],
    { r: '#f878f8', w: '#fcfcfc', l: '#bcbcbc' },
  );
  SPRITES.ghost = sprite(
    ['.www.', 'wwwww', 'wkwkw', 'wwwww', 'wwwww', 'w.w.w'],
    { w: '#fcfcfc', k: '#000000' },
  );
  SPRITES.chain = sprite(['.gg.', 'g..g', '.gg.'], { g: '#bcbcbc' });
  return SPRITES;
}

// 3x5 bitmap font for in-canvas labels (goal / limit lines).
const GLYPHS = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110',
  E: '111100110100111', F: '111100110100100', G: '011100101101011', H: '101101111101101',
  I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111',
  M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100',
  Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101',
  Y: '101101010010010', Z: '111001010100111', 0: '111101101101111', 1: '010110010010111',
  2: '110001010100111', 3: '110001010001110', 4: '101101111001001', 5: '111100110001110',
  6: '011100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001110',
  ' ': '000000000000000', '.': '000000000000010', '!': '010010010000010',
};

export function drawText(g, text, x, y, color, scale = 1) {
  const clean = text.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  g.fillStyle = color;
  let cx = Math.round(x);
  for (const ch of clean) {
    const bits = GLYPHS[ch] || GLYPHS[' '];
    for (let i = 0; i < 15; i++) {
      if (bits[i] === '1') g.fillRect(cx + (i % 3) * scale, Math.round(y) + Math.floor(i / 3) * scale, scale, scale);
    }
    cx += 4 * scale;
  }
}
