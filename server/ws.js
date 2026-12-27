// Attaches the WebSocket game server (path /ws) to an existing Node HTTP server.
import { WebSocketServer, WebSocket } from 'ws';
import { createLobby } from './rooms.js';
import { parseClientMessage, MAX_RAW_BYTES, MSG, WS_PATH } from '../shared/protocol.js';

export const HEARTBEAT_MS = 20000;

// Exact path match on /ws; a query string is allowed (e.g. /ws?v=1), anything else is not ours.
export function isGamePath(url) {
  if (typeof url !== 'string') return false;
  const q = url.indexOf('?');
  return (q === -1 ? url : url.slice(0, q)) === WS_PATH;
}

// rejectOtherUpgrades: set by the production server, where nothing else handles
// upgrades; a foreign upgrade left open would hang and its socket errors would be
// unhandled (crashing the process). Vite dev keeps it off so HMR sockets survive.
export function attachGameServer(
  httpServer,
  { lobby = createLobby(), heartbeatMs = HEARTBEAT_MS, rejectOtherUpgrades = false } = {},
) {
  // maxPayload leaves headroom for multi-byte characters; the protocol enforces 64 KB of text.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_RAW_BYTES * 4 });
  httpServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => { /* client resets must never crash the server */ });
    if (!isGamePath(req.url)) {
      if (rejectOtherUpgrades) socket.destroy();
      return; // otherwise leave Vite HMR (and any other) sockets alone
    }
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
