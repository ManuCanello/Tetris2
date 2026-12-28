import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import WebSocket from 'ws';
import { createLobby } from '../server/rooms.js';
import { attachGameServer, isGamePath } from '../server/ws.js';
import {
  parseClientMessage, validateClientMessage, MAX_PLAYERS, CODE_ALPHABET, MSG, SPELL_IDS, SPELL_RATE_PER_SEC,
  MODES, TIME_LIMITS, MAX_SCORE,
} from '../shared/protocol.js';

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
      JSON.stringify({ t: 'mode', mode: 'wizard' }),
      JSON.stringify({ t: 'result', status: 'won', time: 1 }),
      JSON.stringify({ t: 'state', snap: {}, height: 'x', lives: 3, status: 'playing' }),
      JSON.stringify({ t: 'spell', target: 'p1', spell: 5 }),
      JSON.stringify({ t: 'state', snap: { a: 'x'.repeat(70000) }, height: 1, lives: 3, status: 'playing' }),
    ];
    for (const raw of bad) expect(parseClientMessage(raw)).toEqual({ ok: false, code: 'badRequest' });
  });
});

describe('protocol hardening (L7)', () => {
  const st = (o) => ({ t: 'state', snap: { pieces: [] }, height: 3, lives: 2, status: 'playing', ...o });
  const BAD = { ok: false, code: 'badRequest' };

  it('allowlists the exact spell ids from L4', () => {
    expect(SPELL_IDS).toEqual([
      'petrify', 'ivy', 'towerPiece', 'extraLife', 'undo',
      'large', 'mystery', 'slowDown', 'fastBrick', 'iceBrick', 'autoRotate', 'noRotate', 'bubble', 'ghosts', 'mist', 'grass',
      'super', 'superDuper',
    ]);
    for (const spell of SPELL_IDS) {
      expect(validateClientMessage({ t: 'spell', target: 'p1', spell })).toEqual({ ok: true, msg: { t: 'spell', target: 'p1', spell } });
    }
    for (const spell of ['nuke', 'MIST', '__proto__', 'constructor', '', 'mist ', 'autoBuild']) {
      expect(validateClientMessage({ t: 'spell', target: 'p1', spell })).toEqual(BAD);
    }
  });

  it('range-checks height (0..1000) and lives (0..3, null when the mode has no lives)', () => {
    for (const height of [0, 0.5, 1000]) expect(validateClientMessage(st({ height })).ok).toBe(true);
    for (const lives of [0, 3, null]) expect(validateClientMessage(st({ lives })).ok).toBe(true);
    for (const height of [-0.1, 1000.1, 1e9, Infinity, NaN, null]) expect(validateClientMessage(st({ height }))).toEqual(BAD);
    for (const lives of [-1, 4, 99, Infinity, '3', undefined]) expect(validateClientMessage(st({ lives }))).toEqual(BAD);
  });

  it('rejects array (and non-object) snapshots', () => {
    for (const snap of [[], [1, 2], 'x', 5, null, true]) expect(validateClientMessage(st({ snap }))).toEqual(BAD);
    expect(parseClientMessage(JSON.stringify(st({ snap: [] })))).toEqual(BAD);
  });

  it('rate-limits spells to 2/s per client (extra spells silently dropped)', () => {
    expect(SPELL_RATE_PER_SEC).toBe(2);
    const env = setup();
    const { host, others } = roomOf(env, 3);
    host.send({ t: 'start' });
    [host, ...others].forEach((c) => c.clear());
    for (let i = 0; i < 6; i++) host.send({ t: 'spell', target: others[0].id, spell: 'mist' });
    expect(others[0].all('spell')).toHaveLength(2);
    expect(host.all('error')).toHaveLength(0);
    // per client: another sender still has its own budget
    others[1].send({ t: 'spell', target: others[0].id, spell: 'grass' });
    expect(others[0].all('spell')).toHaveLength(3);
    env.clock.advance(1001);
    host.send({ t: 'spell', target: others[0].id, spell: 'bubble' });
    expect(others[0].all('spell')).toHaveLength(4);
    expect(others[0].last('spell')).toEqual({ t: 'spell', from: host.id, spell: 'bubble' });
  });

  it('bad state/spell messages answer badRequest and are not relayed', () => {
    const env = setup();
    const { host, others } = roomOf(env, 2);
    host.send({ t: 'start' });
    [host, ...others].forEach((c) => c.clear());
    host.send(st({ snap: [] }));
    host.send(st({ height: 5000 }));
    host.send(st({ lives: 7 }));
    host.send({ t: 'spell', target: others[0].id, spell: 'nuke' });
    expect(host.all('error')).toEqual(Array(4).fill({ t: 'error', code: 'badRequest' }));
    expect(others[0].all('state')).toHaveLength(0);
    expect(others[0].all('spell')).toHaveLength(0);
    host.send(st({ lives: null }));
    expect(others[0].last('state')).toEqual({ ...st({ lives: null }), from: host.id });
  });

  it('matches the /ws path exactly, allowing a query string', () => {
    for (const url of ['/ws', '/ws?x=1', '/ws?']) expect(isGamePath(url)).toBe(true);
    for (const url of ['/wsx', '/ws/', '/ws/abc', '/foo/ws', '/', '', undefined, '/WS', '/wss?x']) expect(isGamePath(url)).toBe(false);
  });
});

describe('puzzle protocol (S23)', () => {
  const BAD = { ok: false, code: 'badRequest' };
  it('accepts the puzzle mode and an optional result score in -10000..10000 (placed - lost can be negative)', () => {
    expect(validateClientMessage({ t: 'mode', mode: 'puzzle' })).toEqual({ ok: true, msg: { t: 'mode', mode: 'puzzle' } });
    expect(validateClientMessage({ t: 'result', status: 'finished', time: 3 })).toEqual({ ok: true, msg: { t: 'result', status: 'finished', time: 3 } });
    for (const score of [-10000, -3, 0, 7, 10000]) {
      expect(validateClientMessage({ t: 'result', status: 'finished', time: 3, score }))
        .toEqual({ ok: true, msg: { t: 'result', status: 'finished', time: 3, score } });
    }
    for (const score of [-10001, 10000.5, NaN, Infinity, '5', null]) {
      expect(validateClientMessage({ t: 'result', status: 'finished', time: 3, score })).toEqual(BAD);
    }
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

  it('puzzle: ends when every player finished or left; ranking by score desc then time', () => {
    const env = setup();
    const { host, others } = roomOf(env, 4, 'puzzle');
    host.send({ t: 'start' });
    expect(host.last('start').mode).toBe('puzzle');
    others[0].send({ t: 'result', status: 'finished', time: 30, score: 5 });
    others[1].send({ t: 'result', status: 'finished', time: 20, score: 5 });
    others[1].send({ t: 'result', status: 'finished', time: 50, score: 9 }); // duplicate ignored
    host.send({ t: 'result', status: 'out', time: 10, score: 99 }); // puzzle has no 'out'
    expect(host.last('ended')).toBeUndefined();
    host.send({ t: 'result', status: 'finished', time: 40, score: 8 });
    expect(host.last('ended')).toBeUndefined();
    env.lobby.disconnect(others[2].id);
    const ended = { t: 'ended', winnerId: host.id, ranking: [host.id, others[1].id, others[0].id, others[2].id] };
    for (const c of [host, others[0], others[1]]) expect(c.last('ended')).toEqual(ended);
    expect(host.last('room').started).toBe(false);
  });

  it('puzzle: a missing score counts as 0 and race ignores the score', () => {
    const env = setup();
    const { host, others } = roomOf(env, 2, 'puzzle');
    host.send({ t: 'start' });
    host.send({ t: 'result', status: 'finished', time: 5 });
    others[0].send({ t: 'result', status: 'finished', time: 9, score: 1 });
    expect(host.last('ended')).toEqual({ t: 'ended', winnerId: others[0].id, ranking: [others[0].id, host.id] });
    const r = setup();
    const race = roomOf(r, 2, 'race');
    race.host.send({ t: 'start' });
    race.others[0].send({ t: 'result', status: 'finished', time: 9, score: 0 });
    expect(race.host.last('ended')).toEqual({ t: 'ended', winnerId: race.others[0].id, ranking: [race.others[0].id, race.host.id] });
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

  it('accepts /ws with a query string and ignores other upgrade paths', async () => {
    server = http.createServer();
    const wss = attachGameServer(server);
    server.on('close', () => wss.close());
    // Stand-in for other upgrade handlers (e.g. Vite HMR): reject what the game server leaves alone.
    server.on('upgrade', (req, socket) => {
      if (!isGamePath(req.url)) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    const ok = new WebSocket(`ws://127.0.0.1:${port}/ws?v=1`);
    sockets.push(ok);
    const first = await new Promise((res, rej) => { ok.once('message', (d) => res(JSON.parse(String(d)))); ok.once('error', rej); });
    expect(first.t).toBe('welcome');
    const bad = new WebSocket(`ws://127.0.0.1:${port}/wsx`);
    sockets.push(bad);
    const outcome = await new Promise((res) => {
      bad.once('open', () => res('open'));
      bad.once('error', () => res('rejected'));
    });
    expect(outcome).toBe('rejected');
    expect(wss.clients.size).toBe(1);
  }, 10000);
});

describe('foreign upgrade paths (production server)', () => {
  it('destroys non-/ws upgrades when rejectOtherUpgrades is set, and a client reset does not throw', async () => {
    const { default: httpMod } = await import('node:http');
    const { default: net } = await import('node:net');
    const { attachGameServer: attach } = await import('../server/ws.js');
    const srv = httpMod.createServer();
    const wss = attach(srv, { rejectOtherUpgrades: true });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const uncaught = [];
    const onErr = (e) => uncaught.push(e);
    process.on('uncaughtException', onErr);
    const closed = await new Promise((resolve) => {
      const sock = net.connect(port, '127.0.0.1', () => {
        sock.write('GET /wsx HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
      });
      sock.on('error', () => {});
      sock.on('close', () => resolve(true));
      setTimeout(() => { sock.resetAndDestroy?.(); resolve(false); }, 1000);
    });
    await new Promise((r) => setTimeout(r, 100));
    process.off('uncaughtException', onErr);
    expect(closed).toBe(true); // the server closed the foreign upgrade itself
    expect(uncaught).toEqual([]);
    wss.close();
    srv.close();
  });
});

describe('result hardening (verifier advisories, S23.5)', () => {
  it('rejects fractional scores and negative times; keeps valid ones', () => {
    for (const score of [3.5, 1e-9, -0.5]) {
      expect(validateClientMessage({ t: 'result', status: 'finished', time: 1, score }).ok).toBe(false);
    }
    for (const time of [-1, -1e300]) {
      expect(validateClientMessage({ t: 'result', status: 'finished', time }).ok).toBe(false);
    }
    expect(validateClientMessage({ t: 'result', status: 'finished', time: 0, score: -3 }).ok).toBe(true);
    expect(validateClientMessage({ t: 'result', status: 'out', time: 12.3 }).ok).toBe(true);
  });
});

describe('state score for puzzle rivals (S43)', () => {
  const st = (o) => ({ t: 'state', snap: { pieces: [] }, height: 3, lives: null, status: 'playing', ...o });
  const BAD = { ok: false, code: 'badRequest' };

  it('state accepts an optional integer score in -10000..10000 and keeps it', () => {
    expect(validateClientMessage(st())).toEqual({ ok: true, msg: st() });
    for (const score of [-10000, -2, 0, 9, 10000]) {
      expect(validateClientMessage(st({ score }))).toEqual({ ok: true, msg: st({ score }) });
    }
    for (const score of [-10001, 1000000, 2.5, NaN, Infinity, '5', null]) {
      expect(validateClientMessage(st({ score }))).toEqual(BAD);
    }
  });

  it('the server relays the state score to the other players', () => {
    const env = setup();
    const { host, others } = roomOf(env, 2, 'puzzle');
    host.send({ t: 'start' });
    [host, ...others].forEach((c) => c.clear());
    host.send(st({ score: 7 }));
    expect(others[0].last('state')).toEqual({ ...st({ score: 7 }), from: host.id });
    host.send(st({ score: 1.5 }));
    expect(host.all('error')).toEqual([{ t: 'error', code: 'badRequest' }]);
    expect(others[0].all('state')).toHaveLength(1);
    env.clock.advance(1001);
    host.send(st()); // no score: relayed without one (race/survival unchanged)
    expect(others[0].last('state')).toEqual({ ...st(), from: host.id });
    expect(others[0].last('state')).not.toHaveProperty('score');
  });
});

describe('classic mode (S47)', () => {
  const BAD = { ok: false, code: 'badRequest' };

  it('protocol: classic mode, time option and NES-sized scores', () => {
    expect(MODES).toContain('classic');
    expect(TIME_LIMITS).toEqual([120, 180, 300]);
    expect(validateClientMessage({ t: 'mode', mode: 'classic' })).toEqual({ ok: true, msg: { t: 'mode', mode: 'classic' } });
    for (const timeLimit of [null, 120, 180, 300]) {
      expect(validateClientMessage({ t: 'mode', mode: 'classic', timeLimit }))
        .toEqual({ ok: true, msg: { t: 'mode', mode: 'classic', timeLimit } });
    }
    for (const timeLimit of [60, 0, -120, '120', 1e9, true, NaN, 120.5]) {
      expect(validateClientMessage({ t: 'mode', mode: 'classic', timeLimit })).toEqual(BAD);
    }
    for (const score of [999999, 250000]) {
      expect(validateClientMessage({ t: 'result', status: 'out', time: 3, score }).ok).toBe(true);
      expect(validateClientMessage({ t: 'state', snap: {}, height: 1, lives: null, status: 'playing', score }).ok).toBe(true);
    }
    expect(MAX_SCORE).toBe(999999);
    expect(validateClientMessage({ t: 'result', status: 'out', time: 3, score: 1000000 })).toEqual(BAD);
  });

  it('the host sets the time option; the room shows it and the start carries it (race start unchanged)', () => {
    const env = setup();
    const { host, others } = roomOf(env, 2);
    expect(host.last('room').timeLimit).toBeNull();
    host.send({ t: 'mode', mode: 'classic', timeLimit: 180 });
    expect(others[0].last('room')).toMatchObject({ mode: 'classic', timeLimit: 180 });
    others[0].send({ t: 'mode', mode: 'classic', timeLimit: 120 }); // only the host
    expect(others[0].last('error')).toEqual({ t: 'error', code: 'badRequest' });
    host.send({ t: 'start' });
    for (const c of [host, ...others]) expect(c.last('start')).toMatchObject({ mode: 'classic', timeLimit: 180 });

    const r = setup();
    const race = roomOf(r, 1);
    race.host.send({ t: 'mode', mode: 'classic', timeLimit: 300 });
    race.host.send({ t: 'mode', mode: 'race' }); // other modes clear it
    expect(race.host.last('room').timeLimit).toBeNull();
    race.host.send({ t: 'start' });
    expect(race.host.last('start')).not.toHaveProperty('timeLimit');
    const u = setup();
    const untimed = roomOf(u, 1, 'classic');
    untimed.host.send({ t: 'start' });
    expect(untimed.host.last('start')).toMatchObject({ mode: 'classic', timeLimit: null });
  });

  it('untimed: ends when every player reported or left; ranking by points', () => {
    const env = setup();
    const { host, others } = roomOf(env, 4, 'classic');
    host.send({ t: 'start' });
    others[0].send({ t: 'result', status: 'out', time: 30, score: 1200 });
    others[0].send({ t: 'result', status: 'out', time: 31, score: 99999 }); // duplicate ignored
    host.send({ t: 'result', status: 'out', time: 50, score: 400 });
    expect(host.last('ended')).toBeUndefined();
    others[1].send({ t: 'result', status: 'finished', time: 60, score: 4800 });
    expect(host.last('ended')).toBeUndefined();
    env.lobby.disconnect(others[2].id);
    const ended = { t: 'ended', winnerId: others[1].id, ranking: [others[1].id, others[0].id, host.id, others[2].id] };
    for (const c of [host, others[0], others[1]]) expect(c.last('ended')).toEqual(ended);
    expect(host.last('room').started).toBe(false);
  });

  it('timed: the server ends the room when the time is up, ranking everyone by points', () => {
    const env = setup();
    const { host, others } = roomOf(env, 2);
    host.send({ t: 'mode', mode: 'classic', timeLimit: 120 });
    host.send({ t: 'start' });
    const st = (score) => ({ t: 'state', snap: { classic: true }, height: 3, lives: null, status: 'playing', score });
    host.send({ t: 'result', status: 'out', time: 40, score: 500 });
    env.clock.advance(100_000);
    others[0].send(st(900));
    expect(host.last('ended')).toBeUndefined();
    env.clock.advance(30_000); // past the limit (plus a short grace)
    others[0].send(st(900));
    expect(host.last('ended')).toEqual({ t: 'ended', winnerId: others[0].id, ranking: [others[0].id, host.id] });
  });
});
