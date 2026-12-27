// Generates the PWA pixel-art icons (S3, T8) with no dependencies.
//
//   Usage:  node scripts/make-icons.js
//
// Writes client/public/icons/icon-192.png, icon-512.png, maskable-512.png and
// client/public/favicon.png (64). The PNGs are committed; re-run after editing
// the design below. Exports the encoder for test/pwa.test.js.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------- minimal PNG encoder (8-bit RGBA, filter none) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export function encodePNG(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type RGBA
  // compression, filter, interlace = 0
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- pixel-art design on a 32x32 logical grid ----------
const GRID = 32;
const CELL = 4; // one tetromino block = 4x4 logical pixels
const BG = [0x00, 0x00, 0x00]; // NES black well
const GOLD = [0xf5, 0xc2, 0x42];
const COLORS = {
  I: [0x3e, 0xe0, 0xe8],
  O: [0xf7, 0xd3, 0x3c],
  T: [0xa1, 0x5e, 0xe8],
  S: [0x4f, 0xd6, 0x5a],
  Z: [0xef, 0x4b, 0x5b],
  J: [0x3d, 0x6c, 0xf0],
};
// [piece, cellX, cellY] on an 8x8 block grid: a small leaning tower + a falling Z.
const BLOCKS = [
  ['I', 1, 6], ['I', 2, 6], ['I', 3, 6], ['I', 4, 6],
  ['O', 5, 5], ['O', 6, 5], ['O', 5, 6], ['O', 6, 6],
  ['S', 2, 4], ['S', 3, 4], ['S', 1, 5], ['S', 2, 5],
  ['J', 4, 3], ['J', 4, 4], ['J', 4, 5], ['J', 3, 5],
  ['T', 5, 2], ['T', 5, 3], ['T', 5, 4], ['T', 6, 3],
  ['Z', 2, 1], ['Z', 3, 1], ['Z', 3, 2], ['Z', 4, 2],
];

const mix = (c, to, t) => c.map((v, i) => Math.round(v + (to[i] - v) * t));

function designGrid() {
  const g = Array.from({ length: GRID * GRID }, () => BG);
  const set = (x, y, c) => {
    if (x >= 0 && y >= 0 && x < GRID && y < GRID) g[y * GRID + x] = c;
  };
  for (const [p, cx, cy] of BLOCKS) {
    const base = COLORS[p];
    const light = mix(base, [255, 255, 255], 0.45);
    const dark = mix(base, [0, 0, 0], 0.4);
    for (let dy = 0; dy < CELL; dy++) {
      for (let dx = 0; dx < CELL; dx++) {
        let c = base;
        if (dy === CELL - 1 || dx === CELL - 1) c = dark; // bevel shadow
        else if (dy === 0 || dx === 0) c = light; // bevel highlight
        set(cx * CELL + dx, cy * CELL + dy, c);
      }
    }
    set(cx * CELL + 1, cy * CELL + 1, mix(base, [255, 255, 255], 0.75)); // glint
  }
  // Gold platform under the tower.
  for (let x = 3; x <= 28; x++) {
    set(x, 28, GOLD);
    set(x, 29, mix(GOLD, [0, 0, 0], 0.35));
  }
  // Gold sparkle (magic accent) top-right.
  for (const [x, y] of [[26, 3], [25, 4], [26, 4], [27, 4], [26, 5], [26, 2], [24, 4], [28, 4], [26, 6]]) {
    set(x, y, x === 26 && y === 4 ? [255, 250, 220] : GOLD);
  }
  return g;
}

/** Renders the icon as RGBA. Maskable keeps all art inside the central 80% circle. */
export function drawIcon(size, { maskable = false } = {}) {
  const grid = designGrid();
  const scale = maskable ? Math.floor((size * 0.53) / GRID) : Math.floor(size / GRID);
  const off = Math.floor((size - GRID * scale) / 2);
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = Math.floor((x - off) / scale);
      const gy = Math.floor((y - off) / scale);
      const inside = x >= off && y >= off && gx < GRID && gy < GRID;
      const c = inside ? grid[gy * GRID + gx] : BG;
      const i = (y * size + x) * 4;
      px[i] = c[0];
      px[i + 1] = c[1];
      px[i + 2] = c[2];
      px[i + 3] = 255;
    }
  }
  return px;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const pub = join(root, 'client', 'public');
  const out = [
    ['icons/icon-192.png', 192, false],
    ['icons/icon-512.png', 512, false],
    ['icons/maskable-512.png', 512, true],
    ['favicon.png', 64, false],
  ];
  for (const [rel, size, maskable] of out) {
    const file = join(pub, ...rel.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, encodePNG(size, size, drawIcon(size, { maskable })));
    console.log(`wrote ${rel} (${size}x${size}${maskable ? ', maskable' : ''})`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
