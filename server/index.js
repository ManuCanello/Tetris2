// Production server: serves the built client from dist/ and hosts the ws rooms on /ws.
import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachGameServer } from './ws.js';

const ROOT = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
};

function resolveFile(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^([/\\])+/, '');
  const file = join(ROOT, clean);
  if (!file.startsWith(ROOT)) return null; // path traversal guard
  if (existsSync(file) && statSync(file).isFile()) return file;
  return join(ROOT, 'index.html');
}

const server = http.createServer((req, res) => {
  const file = resolveFile(req.url || '/');
  if (!file || !existsSync(file)) {
    res.writeHead(404).end('Not found (did you run `npm run build`?)');
    return;
  }
  const headers = { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' };
  // Hashed build assets are immutable; HTML and the service worker must revalidate.
  headers['Cache-Control'] = file.includes(`${join('dist', 'assets')}`)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
});

attachGameServer(server, { rejectOtherUpgrades: true });
server.listen(PORT, () => console.log(`tetris2 listening on http://localhost:${PORT}`));
