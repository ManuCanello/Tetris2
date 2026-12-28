// Transport-agnostic lobby: rooms, host rules, relays and match results.
// `connect(send)` registers a client whose outgoing messages go through `send(obj)`.
import {
  MAX_PLAYERS, CODE_ALPHABET, CODE_LENGTH, STATE_RATE_PER_SEC, SPELL_RATE_PER_SEC, MSG, ERR, validateClientMessage,
} from '../shared/protocol.js';

const DEFAULT_NAME = 'Player';
// Classic timed games: the server ends the room this long after the time limit
// even if a client never reported (its result may still be in flight).
export const CLASSIC_GRACE_MS = 5000;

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
      t: MSG.ROOM, code: room.code, hostId: room.hostId, mode: room.mode, timeLimit: room.timeLimit, started: room.started,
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

  // Classic (S47.3/S47.4): ends when every player reported (topped out or out of
  // time) or left, or once the time limit (plus grace) passed. Ranking by points
  // desc: reported scores, or the last live score of a player who never reported;
  // players who left go last, in leave order.
  function checkClassicEnd(room) {
    const m = room.match;
    const done = (id) => m.results.has(id) || m.out.includes(id);
    const timeUp = m.deadline != null && now() >= m.deadline;
    if (!timeUp && !m.players.every(done)) return;
    const left = m.out.filter((id) => !m.results.has(id));
    const score = (id) => m.results.get(id)?.score ?? m.scores.get(id) ?? 0;
    const ranked = m.players.filter((id) => !left.includes(id)).sort((a, b) => score(b) - score(a));
    endMatch(room, ranked[0] ?? null, [...ranked, ...left]);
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
    } else if (room.started && room.match.mode === 'classic' && !room.match.out.includes(client.id)) {
      room.match.out.push(client.id);
      checkClassicEnd(room);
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
      const room = { code: newCode(), hostId: c.id, mode: 'race', timeLimit: null, started: false, players: [], match: null };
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
      // The time option only exists in Classic; any other mode clears it.
      room.timeLimit = m.mode === 'classic' ? m.timeLimit ?? null : null;
      broadcast(room, roomView(room));
    },
    [MSG.START](c) {
      const room = c.room;
      if (!room || room.hostId !== c.id || room.started || room.players.length < 1) return error(c, ERR.BAD_REQUEST);
      room.started = true;
      room.match = {
        mode: room.mode, players: room.players.slice(), out: [], heights: new Map(), results: new Map(),
        scores: new Map(), deadline: null,
      };
      const seed = Math.floor(random() * 0x100000000) >>> 0;
      const players = room.players.map((id) => ({ id, name: clients.get(id).name }));
      const start = { t: MSG.START, seed, mode: room.mode, players };
      if (room.mode === 'classic') {
        // Every client plays with the same end condition (S47.3).
        start.timeLimit = room.timeLimit;
        if (room.timeLimit != null) room.match.deadline = now() + room.timeLimit * 1000 + CLASSIC_GRACE_MS;
      }
      broadcast(room, start);
      broadcast(room, roomView(room));
    },
    [MSG.STATE](c, m) {
      const room = c.room;
      if (!room || !room.started) return;
      if (!allow(c.stateTimes, STATE_RATE_PER_SEC)) return; // silently dropped
      room.match.heights.set(c.id, m.height);
      if (m.score !== undefined) room.match.scores.set(c.id, m.score);
      if (room.match.mode === 'classic') {
        checkClassicEnd(room);
        if (!room.started) return;
      }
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
      } else if (match.mode === 'classic') {
        // Topped out ('out') or out of time ('finished'): either ends that game.
        if (match.results.has(c.id)) return;
        match.results.set(c.id, { score: m.score ?? 0, time: m.time });
        checkClassicEnd(room);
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
