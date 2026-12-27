// Thin WebSocket client for the online rooms (protocol in shared/protocol.js; type in field `t`).
// Emits every server message by its `t`, plus 'close' when an established connection drops
// (not after an explicit close()).

const OPEN = 1;

export function wsUrl(loc = globalThis.location) {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}/ws`;
}

// Returns the decoded message, or null unless it is a JSON object with a string `t`.
export function parseServerMessage(raw) {
  if (typeof raw !== 'string') return null;
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (m === null || typeof m !== 'object' || Array.isArray(m) || typeof m.t !== 'string') return null;
  return m;
}

export class Net {
  constructor({ url, WebSocketImpl = globalThis.WebSocket } = {}) {
    this.url = url;
    this.WS = WebSocketImpl;
    this.ws = null;
    this.id = null;
    this.pending = null;
    this.handlers = new Map();
  }

  get connected() {
    return !!this.ws && this.ws.readyState === OPEN && this.id != null;
  }

  // Resolves with the client id from `welcome`; rejects if the socket closes first.
  connect() {
    if (this.pending) return this.pending;
    this.pending = new Promise((resolve, reject) => {
      const ws = new this.WS(this.url ?? wsUrl());
      this.ws = ws;
      let welcomed = false;
      this.rejectPending = (err) => { if (!welcomed) reject(err); };
      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        const m = parseServerMessage(typeof ev.data === 'string' ? ev.data : String(ev.data));
        if (!m) return;
        if (!welcomed && m.t === 'welcome') {
          welcomed = true;
          this.id = m.id;
          resolve(m.id);
        }
        this.emit(m.t, m);
      };
      ws.onerror = () => { /* close follows */ };
      ws.onclose = () => {
        if (this.ws !== ws) return; // closed on purpose or replaced
        this.reset();
        if (!welcomed) reject(new Error('connection failed'));
        else this.emit('close');
      };
    });
    return this.pending;
  }

  reset() {
    this.ws = null;
    this.id = null;
    this.pending = null;
    this.rejectPending = null;
  }

  send(t, payload = {}) {
    if (!this.ws || this.ws.readyState !== OPEN) return false;
    this.ws.send(JSON.stringify({ ...payload, t }));
    return true;
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  emit(type, msg) {
    for (const fn of [...(this.handlers.get(type) || [])]) fn(msg);
  }

  close() {
    const ws = this.ws;
    const reject = this.rejectPending;
    this.reset();
    if (ws) { try { ws.close(); } catch { /* ignore */ } }
    reject?.(new Error('closed'));
  }
}
