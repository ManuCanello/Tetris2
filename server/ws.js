// Attaches the WebSocket game server (path /ws) to an existing Node HTTP server.
import { WebSocketServer } from 'ws';

export function attachGameServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/ws')) return; // leave Vite HMR sockets alone
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ t: 'hello' }));
  });
  return wss;
}
