// Attaches the WebSocket game server (path /ws) to an existing Node HTTP server.
import { WebSocketServer, WebSocket } from 'ws';
import { createLobby } from './rooms.js';
import { parseClientMessage, MAX_RAW_BYTES, MSG } from '../shared/protocol.js';

export const HEARTBEAT_MS = 20000;

export function attachGameServer(httpServer, { lobby = createLobby(), heartbeatMs = HEARTBEAT_MS } = {}) {
  // maxPayload leaves headroom for multi-byte characters; the protocol enforces 64 KB of text.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_RAW_BYTES * 4 });
  httpServer.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/ws')) return; // leave Vite HMR sockets alone
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    const send = (msg) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    };
    const id = lobby.connect(send);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return send({ t: MSG.ERROR, code: 'badRequest' });
      const parsed = parseClientMessage(String(data));
      if (!parsed.ok) return send({ t: MSG.ERROR, code: parsed.code });
      lobby.handle(id, parsed.msg);
    });
    ws.on('close', () => lobby.disconnect(id));
    ws.on('error', () => { /* close follows */ });
  });

  // Heartbeat: terminate sockets that did not answer the previous ping.
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, heartbeatMs);
  timer.unref?.();
  wss.on('close', () => clearInterval(timer));

  wss.lobby = lobby;
  return wss;
}
