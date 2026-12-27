import { defineConfig } from 'vite';
import { attachGameServer } from './server/ws.js';

// The ws game server shares the Vite dev HTTP server, so `npm run dev`
// runs the client and the online rooms in a single process.
function gameServerPlugin() {
  return {
    name: 'tetris2-game-server',
    configureServer(server) {
      if (server.httpServer) attachGameServer(server.httpServer);
    },
    configurePreviewServer(server) {
      if (server.httpServer) attachGameServer(server.httpServer);
    },
  };
}

export default defineConfig({
  root: 'client',
  publicDir: 'public',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { host: true, port: 5173 },
  plugins: [gameServerPlugin()],
  test: { root: '.', include: ['test/**/*.test.js'], environment: 'node' },
});
