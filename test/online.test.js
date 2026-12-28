import { describe, it, expect } from 'vitest';
import { Net, wsUrl, parseServerMessage } from '../client/src/net.js';
import {
  errorKey, lobbyView, playerLabel, matchPlayers, toStateMsg, createSession,
} from '../client/src/online.js';

// Minimal stand-in for the browser WebSocket.
class FakeSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeSocket.instances.push(this);
  }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; this.closeCalled = true; }
  // test helpers
  open() { this.readyState = 1; this.onopen?.({}); }
  receive(data) { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }); }
  drop() { this.readyState = 3; this.onclose?.({}); }
}
const lastSocket = () => FakeSocket.instances[FakeSocket.instances.length - 1];

describe('net', () => {
  it('builds the ws url from the page location', () => {
    expect(wsUrl({ protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/ws');
    expect(wsUrl({ protocol: 'https:', host: 'game.example' })).toBe('wss://game.example/ws');
  });

  it('parses only JSON objects with a string t field', () => {
    expect(parseServerMessage('{"t":"room","code":"ABCD"}')).toEqual({ t: 'room', code: 'ABCD' });
    for (const raw of ['nope', '[]', 'null', '{"x":1}', '{"t":5}', 42, '"t"']) expect(parseServerMessage(raw)).toBeNull();
  });

  it('connect resolves with the welcome id, dispatches messages and sends {t, ...payload}', async () => {
    const net = new Net({ url: 'ws://x/ws', WebSocketImpl: FakeSocket });
    const p = net.connect();
    const ws = lastSocket();
    expect(ws.url).toBe('ws://x/ws');
    ws.open();
    const rooms = [];
    const off = net.on('room', (m) => rooms.push(m));
    ws.receive({ t: 'welcome', id: 'p7' });
    await expect(p).resolves.toBe('p7');
    expect(net.id).toBe('p7');
    expect(net.connected).toBe(true);
    ws.receive('garbage'); // ignored
    ws.receive({ t: 'room', code: 'ABCD' });
    off();
    ws.receive({ t: 'room', code: 'WXYZ' });
    expect(rooms).toEqual([{ t: 'room', code: 'ABCD' }]);
    expect(net.send('join', { code: 'ABCD', t: 'evil' })).toBe(true);
    expect(ws.sent).toEqual([{ t: 'join', code: 'ABCD' }]);
    expect(net.connect()).toBe(p); // idempotent while connected
  });

  it("emits 'close' on an unexpected disconnect, not after close()", async () => {
    const net = new Net({ url: 'ws://x/ws', WebSocketImpl: FakeSocket });
    let closes = 0;
    net.on('close', () => closes++);
    const p = net.connect();
    lastSocket().open();
    lastSocket().receive({ t: 'welcome', id: 'p1' });
    await p;
    lastSocket().drop();
    expect(closes).toBe(1);
    expect(net.connected).toBe(false);
    expect(net.send('create')).toBe(false);

    const p2 = net.connect();
    const ws2 = lastSocket();
    ws2.open();
    ws2.receive({ t: 'welcome', id: 'p2' });
    await expect(p2).resolves.toBe('p2');
    net.close();
    expect(ws2.closeCalled).toBe(true);
    ws2.drop();
    expect(closes).toBe(1);
  });

  it('connect rejects when the socket closes before welcome', async () => {
    const net = new Net({ url: 'ws://x/ws', WebSocketImpl: FakeSocket });
    let closes = 0;
    net.on('close', () => closes++);
    const p = net.connect();
    lastSocket().drop();
    await expect(p).rejects.toThrow();
    expect(closes).toBe(0);
  });
});

describe('online lobby helpers', () => {
  const room = {
    t: 'room', code: 'ABCD', hostId: 'p1', mode: 'survival', started: false,
    players: [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Bob' }],
  };

  it('maps server error codes to i18n keys', () => {
    expect(errorKey('notFound')).toBe('roomNotFound');
    expect(errorKey('full')).toBe('roomFull');
    expect(errorKey('started')).toBe('roomStarted');
    expect(errorKey('badRequest')).toBeNull();
    expect(errorKey('toString')).toBeNull();
  });

  it('host view: host marker, (you), mode choice and start button', () => {
    const v = lobbyView(room, 'p1');
    expect(v).toMatchObject({ inRoom: true, code: 'ABCD', mode: 'survival', isHost: true, showModeChoice: true, showStart: true, hintKey: null });
    expect(v.players).toEqual([
      { id: 'p1', name: 'Ana', host: true, you: true },
      { id: 'p2', name: 'Bob', host: false, you: false },
    ]);
    expect(playerLabel(v.players[0], 'You')).toBe('★ Ana (You)');
    expect(playerLabel(v.players[1], 'You')).toBe('Bob');
    expect(lobbyView({ ...room, players: [room.players[0]] }, 'p1').hintKey).toBe('waitingPlayers');
  });

  it('guest view: no mode choice/start, sees hostStarts', () => {
    const v = lobbyView(room, 'p2');
    expect(v).toMatchObject({ inRoom: true, isHost: false, showModeChoice: false, showStart: false, hintKey: 'hostStarts' });
    expect(playerLabel(v.players[1], 'Vos')).toBe('Bob (Vos)');
  });

  it('left room (code null) or no room means not in a room', () => {
    expect(lobbyView({ t: 'room', code: null, players: [] }, 'p1')).toEqual({ inRoom: false });
    expect(lobbyView(null, 'p1')).toEqual({ inRoom: false });
  });

  it('builds match players: local for me, remote for the rest', () => {
    expect(matchPlayers(room.players, 'p2')).toEqual([
      { id: 'p1', name: 'Ana', type: 'remote' },
      { id: 'p2', name: 'Bob', type: 'local' },
    ]);
  });

  it('state messages stay inside the protocol ranges', () => {
    expect(toStateMsg({ snap: { a: 1 }, height: 4.2, lives: 2, status: 'playing' }))
      .toEqual({ snap: { a: 1 }, height: 4.2, lives: 2, status: 'playing' });
    expect(toStateMsg({ snap: {}, height: -0.3, lives: null, status: 'out' })).toEqual({ snap: {}, height: 0, lives: null, status: 'out' });
    expect(toStateMsg({ snap: {}, height: 5000, lives: 9, status: 'playing' })).toMatchObject({ height: 1000, lives: 3 });
    expect(toStateMsg({ snap: {}, height: NaN, lives: -2, status: 'playing' })).toMatchObject({ height: 0, lives: 0 });
  });
});

describe('online session', () => {
  class FakeMatch {
    constructor(opts) {
      this.opts = opts;
      this.listeners = {};
      this.calls = [];
      FakeMatch.last = this;
    }
    on(e, fn) { (this.listeners[e] ||= []).push(fn); }
    emit(e, ...a) { (this.listeners[e] || []).forEach((fn) => fn(...a)); }
    setRemoteState(...a) { this.calls.push(['setRemoteState', ...a]); }
    applyIncomingSpell(...a) { this.calls.push(['applyIncomingSpell', ...a]); }
    finishOnline(...a) { this.calls.push(['finishOnline', ...a]); }
  }
  function fakeNet() {
    const handlers = {};
    return {
      sent: [],
      send(t, payload = {}) { this.sent.push({ t, ...payload }); return true; },
      on(t, fn) { (handlers[t] ||= []).push(fn); return () => { handlers[t] = handlers[t].filter((f) => f !== fn); }; },
      emit(t, m) { (handlers[t] || []).forEach((fn) => fn(m)); },
    };
  }
  const start = { t: 'start', seed: 99, mode: 'race', players: [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Bob' }] };

  it('creates an online Match from the start message', () => {
    const net = fakeNet();
    const s = createSession({ start, myId: 'p1', net, MatchClass: FakeMatch });
    expect(s.match).toBe(FakeMatch.last);
    expect(s.match.opts).toEqual({
      mode: 'race', seed: 99, online: true,
      players: [{ id: 'p1', name: 'Ana', type: 'local' }, { id: 'p2', name: 'Bob', type: 'remote' }],
    });
  });

  it('forwards local match events to the server', () => {
    const net = fakeNet();
    const { match } = createSession({ start, myId: 'p1', net, MatchClass: FakeMatch });
    match.emit('localState', { snap: { pieces: [] }, height: 2, lives: null, status: 'playing' });
    match.emit('localResult', { status: 'finished', time: 31.5 });
    match.emit('castRemote', 'p2', 'mist');
    expect(net.sent).toEqual([
      { t: 'state', snap: { pieces: [] }, height: 2, lives: null, status: 'playing' },
      { t: 'result', status: 'finished', time: 31.5 },
      { t: 'spell', target: 'p2', spell: 'mist' },
    ]);
  });

  it('forwards the puzzle score in result (negative allowed), clamped to the protocol range (S23.5)', () => {
    const net = fakeNet();
    const { match } = createSession({ start: { ...start, mode: 'puzzle' }, myId: 'p1', net, MatchClass: FakeMatch });
    expect(match.opts.mode).toBe('puzzle');
    match.emit('localResult', { status: 'finished', time: 20, score: 7 });
    match.emit('localResult', { status: 'finished', time: 21, score: -3 });
    match.emit('localResult', { status: 'finished', time: 22, score: 1e9 });
    expect(net.sent).toEqual([
      { t: 'result', status: 'finished', time: 20, score: 7 },
      { t: 'result', status: 'finished', time: 21, score: -3 },
      { t: 'result', status: 'finished', time: 22, score: 999999 },
    ]);
  });

  it('skips localState without an object snapshot (server would reject it)', () => {
    const net = fakeNet();
    const { match } = createSession({ start, myId: 'p1', net, MatchClass: FakeMatch });
    match.emit('localState', { snap: null, height: 0, lives: null, status: 'playing' });
    match.emit('localState', { snap: [], height: 0, lives: null, status: 'playing' });
    expect(net.sent).toEqual([]);
  });

  it('applies incoming state, spells (with sender name) and the server end', () => {
    const net = fakeNet();
    const { match } = createSession({ start, myId: 'p1', net, MatchClass: FakeMatch });
    net.emit('state', { t: 'state', from: 'p2', snap: { s: 1 }, height: 3, lives: 2, status: 'playing' });
    net.emit('spell', { t: 'spell', from: 'p2', spell: 'grass' });
    net.emit('ended', { t: 'ended', winnerId: 'p2', ranking: ['p2', 'p1'] });
    net.emit('ended', { t: 'ended', winnerId: 'p2', ranking: ['p2', 'p1'] }); // duplicate ignored
    expect(match.calls).toEqual([
      ['setRemoteState', 'p2', { snap: { s: 1 }, height: 3, lives: 2, status: 'playing' }],
      ['applyIncomingSpell', 'grass', 'Bob'],
      ['finishOnline', { winnerId: 'p2', ranking: ['p2', 'p1'] }],
    ]);
  });

  it('dispose stops both directions', () => {
    const net = fakeNet();
    const s = createSession({ start, myId: 'p1', net, MatchClass: FakeMatch });
    s.dispose();
    net.emit('spell', { t: 'spell', from: 'p2', spell: 'grass' });
    s.match.emit('castRemote', 'p2', 'mist');
    expect(s.match.calls).toEqual([]);
    expect(net.sent).toEqual([]);
  });
});

describe('online puzzle rival score (S43)', () => {
  function fakeNet() {
    const handlers = {};
    return {
      sent: [],
      send(t, payload = {}) { this.sent.push({ t, ...payload }); return true; },
      on(t, fn) { (handlers[t] ||= []).push(fn); return () => { handlers[t] = handlers[t].filter((f) => f !== fn); }; },
      emit(t, m) { (handlers[t] || []).forEach((fn) => fn(m)); },
    };
  }
  const start = { t: 'start', seed: 4, mode: 'puzzle', players: [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Bob' }] };

  it('toStateMsg keeps the puzzle score (integer, protocol range) and adds none otherwise', () => {
    const base = { snap: { pieces: [] }, height: 2, lives: null, status: 'playing' };
    expect(toStateMsg({ ...base, score: 5 })).toEqual({ ...base, score: 5 });
    expect(toStateMsg({ ...base, score: 1e9 })).toEqual({ ...base, score: 999999 });
    expect(toStateMsg({ ...base, score: 2.7 })).toEqual({ ...base, score: 3 });
    expect(toStateMsg(base)).toEqual(base);
    expect(toStateMsg(base)).not.toHaveProperty('score');
  });

  it('a real online Match sends its score and shows the rival score from incoming state', () => {
    const net = fakeNet();
    const { match } = createSession({ start, myId: 'p1', net });
    match.update(1 / 60);
    const sent = net.sent.filter((m) => m.t === 'state');
    expect(sent.length).toBeGreaterThan(0);
    expect(sent[0].score).toBe(0);
    net.emit('state', { t: 'state', from: 'p2', snap: { pieces: [], height: 1 }, height: 1, lives: null, status: 'playing', score: 4 });
    const bob = match.players.find((p) => p.id === 'p2');
    expect(bob.score).toBe(4);
    net.emit('state', { t: 'state', from: 'p2', snap: { pieces: [], height: 1 }, height: 1, lives: null, status: 'finished', score: 6 });
    expect(bob.finalScore).toBe(6);
  });
});

describe('online classic mode (S47)', () => {
  function fakeNet() {
    const handlers = {};
    return {
      sent: [],
      send(t, payload = {}) { this.sent.push({ t, ...payload }); return true; },
      on(t, fn) { (handlers[t] ||= []).push(fn); return () => { handlers[t] = handlers[t].filter((f) => f !== fn); }; },
      emit(t, m) { (handlers[t] || []).forEach((fn) => fn(m)); },
    };
  }
  const players = [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Bob' }];
  const room = { t: 'room', code: 'ABCD', hostId: 'p1', mode: 'classic', timeLimit: 180, started: false, players };

  it('lobby: the host picks the end condition only in classic; everyone sees the chosen one', () => {
    expect(lobbyView(room, 'p1')).toMatchObject({ timeLimit: 180, showTimeChoice: true, showTimeInfo: false });
    expect(lobbyView(room, 'p2')).toMatchObject({ timeLimit: 180, showTimeChoice: false, showTimeInfo: true });
    expect(lobbyView({ ...room, mode: 'race' }, 'p1')).toMatchObject({ timeLimit: null, showTimeChoice: false, showTimeInfo: false });
    expect(lobbyView({ ...room, timeLimit: undefined }, 'p1').timeLimit).toBeNull();
  });

  it('the start time option reaches the Match; other modes keep their options (PRESERVE)', () => {
    const net = fakeNet();
    const s = createSession({ start: { t: 'start', seed: 9, mode: 'classic', timeLimit: 180, players }, myId: 'p1', net });
    expect(s.match.mode).toBe('classic');
    expect(s.match.timeLimit).toBe(180);
    expect(s.match.local.board.classic).toBe(true);
    const u = createSession({ start: { t: 'start', seed: 9, mode: 'classic', timeLimit: null, players }, myId: 'p1', net: fakeNet() });
    expect(u.match.timeLimit).toBeNull();
  });

  it('a real classic session sends its points and shows the rival points', () => {
    const net = fakeNet();
    const { match } = createSession({ start: { t: 'start', seed: 9, mode: 'classic', timeLimit: null, players }, myId: 'p1', net });
    match.update(1 / 60);
    const sent = net.sent.filter((m) => m.t === 'state');
    expect(sent[0]).toMatchObject({ score: 0, lives: null, status: 'playing' });
    expect(sent[0].snap.classic).toBe(true);
    net.emit('state', { t: 'state', from: 'p2', snap: { classic: true, height: 2 }, height: 2, lives: null, status: 'playing', score: 25000 });
    expect(match.players[1].score).toBe(25000);
  });

  it('toStateMsg keeps NES-sized scores and clamps to the protocol range', () => {
    const base = { snap: { classic: true }, height: 2, lives: null, status: 'playing' };
    expect(toStateMsg({ ...base, score: 250000 })).toEqual({ ...base, score: 250000 });
    expect(toStateMsg({ ...base, score: 1e9 })).toEqual({ ...base, score: 999999 });
  });
});
