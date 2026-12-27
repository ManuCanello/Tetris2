// S3: the game is web + PWA (manifest, icons, service worker, encoder).
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { encodePNG, drawIcon, crc32 } from '../scripts/make-icons.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC = join(ROOT, 'client', 'public');
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readChunks(buf) {
  expect(buf.subarray(0, 8).equals(SIG)).toBe(true);
  const chunks = [];
  let off = 8;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    const crc = buf.readUInt32BE(off + 8 + len);
    expect(crc).toBe(crc32(buf.subarray(off + 4, off + 8 + len)));
    chunks.push({ type, data });
    off += 12 + len;
  }
  return chunks;
}

function ihdr(buf) {
  const chunks = readChunks(buf);
  expect(chunks[0].type).toBe('IHDR');
  return { width: chunks[0].data.readUInt32BE(0), height: chunks[0].data.readUInt32BE(4), chunks };
}

const publicPath = (url) => join(PUBLIC, ...url.replace(/^\//, '').split('/'));

describe('manifest.webmanifest', () => {
  const manifest = JSON.parse(readFileSync(join(PUBLIC, 'manifest.webmanifest'), 'utf8'));

  it('has the required fields from L4', () => {
    expect(manifest.name).toBe('Tetris² — Tower Wizards');
    expect(manifest.short_name).toBe('Tetris²');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('fullscreen');
    expect(manifest.orientation).toBe('any');
    expect(manifest.background_color).toBe('#16123d');
    expect(manifest.theme_color).toBe('#16123d');
    expect(manifest.lang).toBe('es');
    expect(manifest.categories).toContain('games');
  });

  it('declares 192, 512 and maskable icons whose files exist with matching PNG size', () => {
    const sizes = manifest.icons.map((i) => i.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(manifest.icons.some((i) => (i.purpose || '').includes('maskable'))).toBe(true);
    for (const icon of manifest.icons) {
      expect(icon.type).toBe('image/png');
      const file = publicPath(icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(ihdr(readFileSync(file))).toMatchObject({ width: w, height: h });
    }
  });

  it('ships a 64px favicon', () => {
    expect(ihdr(readFileSync(join(PUBLIC, 'favicon.png')))).toMatchObject({ width: 64, height: 64 });
  });
});

describe('sw.js', () => {
  const sw = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');

  it('precaches only files that exist (or the app shell routes)', () => {
    const m = sw.match(/const PRECACHE = \[([\s\S]*?)\]/);
    expect(m).not.toBeNull();
    const urls = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    for (const u of ['/', '/index.html', '/manifest.webmanifest']) expect(urls).toContain(u);
    expect(urls.some((u) => u.startsWith('/icons/'))).toBe(true);
    for (const u of urls) {
      if (u === '/' || u === '/index.html') continue;
      expect(existsSync(publicPath(u)), u).toBe(true);
    }
  });

  it('uses a versioned cache, skips /ws and falls back to index.html offline', () => {
    expect(sw).toMatch(/const CACHE = 'tetris2-v\d+'/);
    expect(sw).toContain("'/ws'");
    expect(sw).toContain('clients.claim');
    expect(sw).toContain("caches.match('/index.html')");
  });
});

describe('PNG encoder', () => {
  it('encodes RGBA pixels that decode back losslessly with valid CRCs', () => {
    const w = 3;
    const h = 2;
    const rgba = Buffer.alloc(w * h * 4);
    for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37) & 255;
    const png = encodePNG(w, h, rgba);
    const { width, height, chunks } = ihdr(png);
    expect([width, height]).toEqual([w, h]);
    const hdr = chunks[0].data;
    expect(hdr[8]).toBe(8); // bit depth
    expect(hdr[9]).toBe(6); // RGBA
    expect(chunks.at(-1).type).toBe('IEND');
    const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
    expect(raw.length).toBe(h * (1 + w * 4));
    for (let y = 0; y < h; y++) {
      expect(raw[y * (1 + w * 4)]).toBe(0); // filter: none
      const row = raw.subarray(y * (1 + w * 4) + 1, (y + 1) * (1 + w * 4));
      expect(row.equals(rgba.subarray(y * w * 4, (y + 1) * w * 4))).toBe(true);
    }
  });

  it('crc32 matches the standard check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('draws an opaque icon with the dark background in the corner', () => {
    const px = drawIcon(64, { maskable: false });
    expect(px.length).toBe(64 * 64 * 4);
    expect([...px.subarray(0, 4)]).toEqual([0x16, 0x12, 0x3d, 255]);
  });

  it('keeps maskable content inside the 80% safe zone', () => {
    const size = 512;
    const px = drawIcon(size, { maskable: true });
    const bg = [0x16, 0x12, 0x3d];
    const r = size * 0.4;
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const dx = x + 0.5 - size / 2;
        const dy = y + 0.5 - size / 2;
        if (dx * dx + dy * dy <= r * r) continue;
        const i = (y * size + x) * 4;
        expect([px[i], px[i + 1], px[i + 2]]).toEqual(bg);
      }
    }
  });
});
