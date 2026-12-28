// Transport-agnostic lobby: rooms, host rules, relays and match results.
// `connect(send)` registers a client whose outgoing messages go through `send(obj)`.
import {
  MAX_PLAYERS, CODE_ALPHABET, CODE_LENGTH, STATE_RATE_PER_SEC, SPELL_RATE_PER_SEC, MSG, ERR, validateClientMessage,
} from '../shared/protocol.js';

const DEFAULT_NAME = 'Player';

export function createLobby({ now = Date.now, random = Math.random } = {}) {
  const clients = new Map(); // id -> {id, name, send, room, stateTimes[]}
  const rooms = new Map(); // code -> room
  let nextId = 1;

  const send = (client, msg) => { try { client.send(msg); } catch { /* transport gone */ } };
  const error = (client, code) => send(client, { t: MSG.ERROR, code });
  const broadcast = (room, msg) => room.players.forEach((id) => send(clients.get(id), msg));
  // Sliding one-second window; returns false (and records nothing) when the budget is spent.
  const allow = (times, max) => {
    const t = now();
    while (times.length && t - times[0] >= 1000) times.shift();
    if (times.length >= max) return false;
    times.push(t);
    return true;
  };

  function roomView(room) {
    return {
      t: MSG.ROOM, code: room.code, hostId: room.hostId, mode: room.mode, started: room.started,
      players: room.players.map((id) => ({ id, name: clients.get(id).name })),
    };
  }

  function newCode() {
    const n = CODE_ALPHABET.length;
    const encode = (k) => {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) { code += CODE_ALPHABET[k % n]; k = Math.floor(k / n); }
      return code;
    };
    const total = n ** CODE_LENGTH;
    const start = Math.floor(random() * total) % total;
    // Random start, then linear probing so a weak/constant RNG can never loop forever.
    for (let i = 0; i < total; i++) {
      const code = encode((start + i) % total);
      if (!rooms.has(code)) return code;
    }
    throw new Error('no free room codes');
  }

  function endMatch(room, winnerId, ranking) {
    room.started = false;
    room.match = null;
    broadcast(room, { t: MSG.ENDED, winnerId, ranking });
    broadcast(room, roomView(room));
  }

  function checkSurvivalEnd(room) {
    const m = room.match;
    const alive = m.players.filter((id) => !m.out.includes(id));
    if (alive.length > 1) return;
    const ranking = [...alive, ...m.out.slice().reverse()];
    endMatch(room, ranking[0] ?? null, ranking);
  }

  // Puzzle: ends once every player finished or left. Finishers rank by score
  // (desc) then time (asc); players who left go last, in leave order.
  function checkPuzzleEnd(room) {
    const m = room.match;
    const done = (id) => m.results.has(id) || m.out.includes(id);
    if (!m.players.every(done)) return;
    const finished = [...m.results.entries()]
      .sort(([, a], [, b]) => b.score - a.score || a.time - b.time)
      .map(([id]) => id);
    const left = m.out.filter((id) => !m.results.has(id));
    const ranking = [...finished, ...left];
    endMatch(room, finished[0] ?? null, ranking);
  }

  function leaveRoom(client) {
    const room = client.room;
    if (!room) return;
    client.room = null;
    room.players = room.players.filter((id) => id !== client.id);
    if (room.players.length === 0) { rooms.delete(room.code); return; }
    if (room.hostId === client.id) room.hostId = room.players[0];
    if (room.started && room.match.mode === 'survival' && !room.match.out.includes(client.id)) {
      room.match.out.push(client.id);
      checkSurvivalEnd(room);
    } else if (room.started && room.match.mode === 'puzzle' && !room.match.out.includes(client.id)) {
      room.match.out.push(client.id);
      checkPuzzleEnd(room);
    }
    broadcast(room, roomView(room));
  }

  function joinRoom(client, room) {
    if (client.room) leaveRoom(client);
    room.players.push(client.id);
    client.room = room;
    broadcast(room, roomView(room));
  }

  const handlers = {
    [MSG.HELLO](c, m) {
      c.name = m.name;
      if (c.room) broadcast(c.room, roomView(c.room));
    },
    [MSG.CREATE](c) {
      const room = { code: newCode(), hostId: c.id, mode: 'race', started: false, players: [], match: null };
      rooms.set(room.code, room);
      joinRoom(c, room);
    },
    [MSG.JOIN](c, m) {
      const room = rooms.get(m.code);
      if (!room) return error(c, ERR.NOT_FOUND);
      if (room === c.room) return send(c, roomView(room));
      if (room.started) return error(c, ERR.STARTED);
      if (room.players.length >= MAX_PLAYERS) return error(c, ERR.FULL);
      joinRoom(c, room);
    },
    [MSG.MODE](c, m) {
      const room = c.room;
      if (!room || room.hostId !== c.id || room.started) return error(c, ERR.BAD_REQUEST);
      room.mode = m.mode;
      broadcast(room, roomView(room));
    },
    [MSG.START](c) {
      const room = c.room;
      if (!room || room.hostId !== c.id || room.started || room.players.length < 1) return error(c, ERR.BAD_REQUEST);
      room.started = true;
      room.match = {
        mode: room.mode, players: room.players.slice(), out: [], heights: new Map(), results: new Map(),
      };
      const seed = Math.floor(random() * 0x100000000) >>> 0;
      const players = room.players.map((id) => ({ id, name: clients.get(id).name }));
      broadcast(room, { t: MSG.START, seed, mode: room.mode, players });
      broadcast(room, roomView(room));
    },
    [MSG.STATE](c, m) {
      const room = c.room;
      if (!room || !room.started) return;
      if (!allow(c.stateTimes, STATE_RATE_PER_SEC)) return; // silently dropped
      room.match.heights.set(c.id, m.height);
      const out = { t: MSG.STATE, from: c.id, snap: m.snap, height: m.height, lives: m.lives, status: m.status };
      if (m.score !== undefined) out.score = m.score; // Puzzle live score (S43)
      room.players.forEach((id) => { if (id !== c.id) send(clients.get(id), out); });
    },
    [MSG.SPELL](c, m) {
      const room = c.room;
      if (!room || !room.started || m.target === c.id || !room.players.includes(m.target)) return;
      if (!allow(c.spellTimes, SPELL_RATE_PER_SEC)) return; // silently dropped
      send(clients.get(m.target), { t: MSG.SPELL, from: c.id, spell: m.spell });
    },
    [MSG.RESULT](c, m) {
      const room = c.room;
      if (!room || !room.started) return;
      const match = room.match;
      if (match.mode === 'race') {
        if (m.status !== 'finished') return;
        const h = (id) => match.heights.get(id) ?? 0;
        const rest = match.players.filter((id) => id !== c.id).sort((a, b) => h(b) - h(a));
        endMatch(room, c.id, [c.id, ...rest]);
      } else if (match.mode === 'puzzle') {
        if (m.status !== 'finished' || match.results.has(c.id)) return;
        match.results.set(c.id, { score: m.score ?? 0, time: m.time });
        checkPuzzleEnd(room);
      } else {
        if (m.status !== 'out' || match.out.includes(c.id)) return;
        match.out.push(c.id);
        checkSurvivalEnd(room);
      }
    },
    [MSG.LEAVE](c) {
      const room = c.room;
      leaveRoom(c);
      if (room) send(c, { t: MSG.ROOM, code: null, hostId: null, mode: null, players: [], started: false });
    },
  };

  return {
    connect(sendFn) {
      const id = 'p' + nextId++;
      const client = { id, name: DEFAULT_NAME, send: sendFn, room: null, stateTimes: [], spellTimes: [] };
      clients.set(id, client);
      send(client, { t: MSG.WELCOME, id });
      return id;
    },
    handle(clientId, msg) {
      const client = clients.get(clientId);
      if (!client) return;
      const v = validateClientMessage(msg);
      if (!v.ok) return error(client, v.code);
      handlers[v.msg.t](client, v.msg);
    },
    disconnect(clientId) {
      const client = clients.get(clientId);
      if (!client) return;
      leaveRoom(client);
      clients.delete(clientId);
    },
    roomCount: () => rooms.size,
  };
}
