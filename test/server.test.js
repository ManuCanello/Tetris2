import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import WebSocket from 'ws';
import { createLobby } from '../server/rooms.js';
import { attachGameServer } from '../server/ws.js';
import { parseClientMessage, MAX_PLAYERS, CODE_ALPHABET, MSG } from '../shared/protocol.js';

function setup(opts = {}) {
  let t = 0;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const lobby = createLobby({ now: clock.now, random: opts.random || (() => 0.5), ...opts });
  const clients = {};
  function add(name) {
    const inbox = [];
    const id = lobby.connect((m) => inbox.push(m));
    const c = {
      id, inbox,
      send: (msg) => lobby.handle(id, msg),
      last: (type) => [...inbox].reverse().find((m) => m.t === type),
      all: (type) => inbox.filter((m) => m.t === type),
      clear: () => { inbox.length = 0; },
    };
    if (name) c.send({ t: 'hello', name });
    clients[name || id] = c;
    return c;
  }
  return { lobby, clock, add, clients };
}

function roomOf(env, n, mode) {
  const host = env.add('host');
  host.send({ t: 'create' });
  const code = host.last('room').code;
  const others = [];
  for (let i = 1; i < n; i++) {
    const c = env.add('p' + i);
    c.send({ t: 'join', code });
    others.push(c);
  }
  if (mode) host.send({ t: 'mode', mode });
  return { host, others, code };
}

describe('protocol', () => {
  it('exposes constants', () => {
    expect(MAX_PLAYERS).toBe(4);
    expect(CODE_ALPHABET).not.toMatch(/[IO]/);
    expect(CODE_ALPHABET).toHaveLength(24);
    expect(MSG.STATE).toBe('state');
  });

  it('parses valid messages and normalizes name/code', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'hello', name: '  Ana  ' }))).toEqual({ ok: true, msg: { t: 'hello', name: 'Ana' } });
    expect(parseClientMessage(JSON.stringify({ t: 'join', code: 'abcd' }))).toEqual({ ok: true, msg: { t: 'join', code: 'ABCD' } });
    expect(parseClientMessage(JSON.stringify({ t: 'result', status: 'out', time: 12 })).ok).toBe(true);
  });

  it('rejects invalid messages with badRequest', () => {
    const bad = [
      'not json', '[]', 'null', JSON.stringify({ t: 'nope' }),
      JSON.stringify({ t: 'hello', name: 'x'.repeat(13) }),
      JSON.stringify({ t: 'hello', name: '   ' }),
      JSON.stringify({ t: 'join', code: 'ABC' }),
      JSON.stringify({ t: 'join', code: 'ABIO' }),
      JSON.stringify({ t: 'mode', mode: 'puzzle' }),
      JSON.stringify({ t: 'result', status: 'won', time: 1 }),
      JSON.stringify({ t: 'state', snap: {}, height: 'x', lives: 3, status: 'playing' }),
      JSON.stringify({ t: 'spell', target: 'p1', spell: 5 }),
      JSON.stringify({ t: 'state', snap: { a: 'x'.repeat(70000) }, height: 1, lives: 3, status: 'playing' }),
    ];
    for (const raw of bad) expect(parseClientMessage(raw)).toEqual({ ok: false, code: 'badRequest' });
  });
});

describe('lobby rooms', () => {
  it('welcomes on connect and creates a room with a valid code', () => {
    const env = setup();
    const a = env.add();
    expect(a.inbox[0]).toEqual({ t: 'welcome', id: a.id });
    a.send({ t: 'hello', name: 'Ana' });
    a.send({ t: 'create' });
    const room = a.last('room');
    expect(room.code).toMatch(new RegExp(`^[${CODE_ALPHABET}]{4}$`));
    expect(room).toMatchObject({ hostId: a.id, mode: 'race', started: false, players: [{ id: a.id, name: 'Ana' }] });
  });

  it('joins, broadcasts the room, and rejects notFound/full/started', () => {
    const env = setup();
    const { host, others, code } = roomOf(env, 4);
    expect(host.last('room').players.map((p) => p.id)).toEqual([host.id, ...others.map((o) => o.id)]);
    expect(others[0].last('room').players).toHaveLength(4);

    const fifth = env.add('fifth');
    fifth.send({ t: 'join', code });
    expect(fifth.last('error')).toEqual({ t: 'error', code: 'full' });
    expect(host.last('room').players).toHaveLength(4);

    fifth.send({ t: 'join', code: code === 'ZZZZ' ? 'YYYY' : 'ZZZZ' });
    expect(fifth.last('error')).toEqual({ t: 'error', code: 'notFound' });

    others[2].send({ t: 'leave' });
    host.send({ t: 'start' });
    fifth.send({ t: 'join', code });
    expect(fifth.last('error')).toEqual({ t: 'error', code: 'started' });
  });

  it('only the host can set mode and start; start broadcasts seed, mode and players', () => {
    const env = setup({ random: () => 0.25 });
    const { host, others } = roomOf(env, 2);
    const guest = others[0];
    guest.send({ t: 'mode', mode: 'survival' });
    expect(guest.last('error')).toEqual({ t: 'error', code: 'badRequest' });
    expect(host.last('room').mode).toBe('race');
    guest.send({ t: 'start' });
    expect(guest.last('error')).toEqual({ t: 'error', code: 'badRequest' });
    expect(host.last('start')).toBeUndefined();

    host.send({ t: 'mode', mode: 'survival' });
    expect(guest.last('room').mode).toBe('survival');
    host.send({ t: 'start' });
    const expected = { t: 'start', seed: Math.floor(0.25 * 0x100000000) >>> 0, mode: 'survival',
      players: [{ id: host.id, name: 'host' }, { id: guest.id, name: 'p1' }] };
    expect(host.last('start')).toEqual(expected);
    expect(guest.last('start')).toEqual(expected);
    expect(guest.last('room').started).toBe(true);
  });

  it('transfers host on leave and deletes empty rooms', () => {
    const env = setup();
    const { host, others, code } = roomOf(env, 2);
    const guest = others[0];
    host.send({ t: 'leave' });
    expect(guest.last('room')).toMatchObject({ hostId: guest.id, players: [{ id: guest.id }] });
    expect(env.lobby.roomCount()).toBe(1);
    env.lobby.disconnect(guest.id);
    expect(env.lobby.roomCount()).toBe(0);
    const late = env.add('late');
    late.send({ t: 'join', code });
    expect(late.last('error')).toEqual({ t: 'error', code: 'notFound' });
  });

  it('relays state to the other members only, rate limited to 15/s per client', () => {
    const env = setup();
    const { host, others } = roomOf(env, 3);
    host.send({ t: 'start' });
    [host, ...others].forEach((c) => c.clear());
    const st = { t: 'state', snap: { pieces: [] }, height: 3.5, lives: 2, status: 'playing' };
    for (let i = 0; i < 20; i++) host.send(st);
    expect(host.all('state')).toHaveLength(0);
    expect(others[0].all('state')).toHaveLength(15);
    expect(others[1].all('state')).toHaveLength(15);
    expect(others[0].last('state')).toEqual({ ...st, from: host.id });
    env.clock.advance(1001);
    host.send(st);
    expect(others[0].all('state')).toHaveLength(16);
  });

  it('relays a spell only to the target in the same started room', () => {
    const env = setup();
    const { host, others } = roomOf(env, 3);
    const outsider = env.add('out');
    outsider.send({ t: 'create' });
    host.send({ t: 'spell', target: others[0].id, spell: 'mist' });
    expect(others[0].all('spell')).toHaveLength(0); // not started yet
    host.send({ t: 'start' });
    host.send({ t: 'spell', target: others[0].id, spell: 'mist' });
    expect(others[0].all('spell')).toEqual([{ t: 'spell', from: host.id, spell: 'mist' }]);
    expect(others[1].all('spell')).toHaveLength(0);
    expect(host.all('spell')).toHaveLength(0);
    host.send({ t: 'spell', target: outsider.id, spell: 'mist' });
    expect(outsider.all('spell')).toHaveLength(0);
  });

  it('race: first finished result ends the match', () => {
    const env = setup();
    const { host, others } = roomOf(env, 3, 'race');
    host.send({ t: 'start' });
    others[1].send({ t: 'state', snap: {}, height: 9, lives: 3, status: 'playing' });
    host.send({ t: 'state', snap: {}, height: 4, lives: 3, status: 'playing' });
    others[0].send({ t: 'result', status: 'finished', time: 40 });
    const ended = { t: 'ended', winnerId: others[0].id, ranking: [others[0].id, others[1].id, host.id] };
    for (const c of [host, ...others]) expect(c.last('ended')).toEqual(ended);
    expect(host.last('room').started).toBe(false);
    host.send({ t: 'result', status: 'finished', time: 41 });
    expect(host.all('ended')).toHaveLength(1);
  });

  it('survival: ends when <=1 player remains, ranking by out order reversed', () => {
    const env = setup();
    const { host, others } = roomOf(env, 3, 'survival');
    host.send({ t: 'start' });
    others[0].send({ t: 'result', status: 'out', time: 10 });
    expect(host.last('ended')).toBeUndefined();
    host.send({ t: 'result', status: 'out', time: 20 });
    const ended = { t: 'ended', winnerId: others[1].id, ranking: [others[1].id, host.id, others[0].id] };
    for (const c of [host, ...others]) expect(c.last('ended')).toEqual(ended);
  });

  it('survival: a disconnect mid-match counts as out', () => {
    const env = setup();
    const { host, others } = roomOf(env, 2, 'survival');
    host.send({ t: 'start' });
    env.lobby.disconnect(others[0].id);
    expect(host.last('ended')).toEqual({ t: 'ended', winnerId: host.id, ranking: [host.id, others[0].id] });
  });

  it('answers badRequest for invalid messages', () => {
    const env = setup();
    const a = env.add('a');
    a.clear();
    a.send({ t: 'bogus' });
    a.send({ t: 'join', code: 'A' });
    a.send({ t: 'start' }); // not in a room
    expect(a.all('error')).toEqual([
      { t: 'error', code: 'badRequest' }, { t: 'error', code: 'badRequest' }, { t: 'error', code: 'badRequest' },
    ]);
  });
});

describe('ws integration', () => {
  let server; let sockets = [];
  afterEach(async () => {
    sockets.forEach((s) => s.terminate());
    sockets = [];
    if (server) await new Promise((r) => server.close(r));
    server = null;
  });

  function client(port) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    sockets.push(ws);
    const inbox = []; const waiters = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      inbox.push(m);
      for (const w of waiters.slice()) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
    });
    const next = (t, pred = () => true) => {
      const found = inbox.find((m) => m.t === t && pred(m));
      if (found) { inbox.splice(inbox.indexOf(found), 1); return Promise.resolve(found); }
      return new Promise((res) => waiters.push({ pred: (m) => m.t === t && pred(m), res: (m) => { inbox.splice(inbox.indexOf(m), 1); res(m); } }));
    };
    const open = new Promise((r) => ws.on('open', r));
    return { ws, next, open, send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)) };
  }

  it('two clients create/join a room and receive start', async () => {
    server = http.createServer();
    const wss = attachGameServer(server);
    server.on('close', () => wss.close());
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    const a = client(port); const b = client(port);
    await Promise.all([a.open, b.open]);
    const wa = await a.next('welcome');
    const wb = await b.next('welcome');
    a.send({ t: 'hello', name: 'Ana' });
    a.send({ t: 'create' });
    const room = await a.next('room');
    b.send({ t: 'hello', name: 'Bob' });
    b.send({ t: 'join', code: room.code });
    await a.next('room', (m) => m.players.length === 2);
    b.send('garbage');
    expect(await b.next('error')).toEqual({ t: 'error', code: 'badRequest' });
    a.send({ t: 'start' });
    const [sa, sb] = await Promise.all([a.next('start'), b.next('start')]);
    expect(sa).toEqual(sb);
    expect(sa.players).toEqual([{ id: wa.id, name: 'Ana' }, { id: wb.id, name: 'Bob' }]);
    expect(Number.isInteger(sa.seed)).toBe(true);
  }, 10000);
});
