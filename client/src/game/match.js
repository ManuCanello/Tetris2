// A match groups every player's tower and applies the game-mode rules
// (Race: reach and hold the goal line; Survival: lives, limit line, speed-up).
import { AABB } from 'planck';
import { Board, BASE_FALL_SPEED } from './board.js';
import { t } from '../i18n.js';

export const GOAL_HOLD = 3; // seconds the tower must stay settled at the goal
export const LIMIT_HOLD = 2; // seconds above the limit before losing a life
export const MAX_LIVES = 3;
export const SPEEDUP_PERIOD = 30; // survival: +10 % fall speed every period
export const SPEEDUP_STEP = 0.1;

export function fmtTime(s) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${ss}`;
}

export class Match {
  constructor({
    mode = 'race',
    seed = 1,
    players = [{ id: 'me', name: 'You', type: 'local' }],
    goalHeight = 20,
    limitHeight = 14,
  } = {}) {
    this.mode = mode;
    this.seed = seed;
    this.goalHeight = goalHeight;
    this.limitHeight = limitHeight;
    this.elapsed = 0;
    this.over = false;
    this.listeners = {};
    const survival = mode === 'survival';
    this.players = players.map((p) => {
      const player = {
        ...p,
        board: p.type === 'remote' ? null : new Board({ seed }),
        snapshot: null,
        height: 0,
        status: 'playing',
        lives: survival ? MAX_LIVES : null,
        maxLives: survival ? MAX_LIVES : null,
        finishTime: null,
        outTime: null,
        goalTimer: 0,
        limitTimer: 0,
      };
      if (player.board) {
        player.baseFallSpeed = player.board.fallSpeed;
        player.board.on('lost', () => this._onLost(player));
      }
      return player;
    });
    this.local = this.players.find((p) => p.type === 'local');
  }

  on(event, fn) {
    (this.listeners[event] ||= []).push(fn);
  }

  emit(event, ...args) {
    for (const fn of this.listeners[event] || []) fn(...args);
  }

  toast(text, kind, playerId) {
    this.emit('toast', text, kind, playerId);
  }

  heightOf(p) {
    if (p.board) return p.board.getTowerHeight();
    return p.height ?? p.snapshot?.height ?? 0;
  }

  update(dt) {
    if (this.over) return;
    this.elapsed += dt;
    const speedMult = 1 + SPEEDUP_STEP * Math.floor(this.elapsed / SPEEDUP_PERIOD);
    for (const p of this.players) {
      if (!p.board) continue; // remote: state arrives through setRemoteState
      if (this.mode === 'survival' && p.status === 'playing') {
        p.board.fallSpeed = (p.baseFallSpeed ?? BASE_FALL_SPEED) * speedMult;
      }
      p.board.step(dt);
      p.height = p.board.getTowerHeight();
      p.snapshot = p.board.snapshot();
      if (p.status !== 'playing') continue;
      if (this.mode === 'race') this._raceRules(p, dt);
      else this._survivalRules(p, dt);
    }
    this._checkEnd();
  }

  _raceRules(p, dt) {
    if (p.height < this.goalHeight) {
      p.goalTimer = 0;
      return;
    }
    // Continuously at the goal; only settled time counts toward the hold.
    if (p.board.isSettled()) p.goalTimer += dt;
    if (p.goalTimer >= GOAL_HOLD - 1e-9) {
      p.status = 'finished';
      p.finishTime = this.elapsed;
      p.board.frozen = true;
    }
  }

  _survivalRules(p, dt) {
    if (p.height <= this.limitHeight) {
      p.limitTimer = 0;
      return;
    }
    p.limitTimer += dt;
    if (p.limitTimer < LIMIT_HOLD - 1e-9) return;
    p.limitTimer = 0;
    const top = this._topPiece(p.board);
    if (top) p.board.removePiece(top, 'removed');
    this.toast(t('overLimit'), 'bad', p.id);
    this._loseLife(p);
  }

  _onLost(p) {
    if (this.over || p.status !== 'playing') return;
    if (this.mode === 'survival') {
      this.toast(t('lifeLost'), 'bad', p.id);
      this._loseLife(p);
    } else {
      this.toast(t('lostBlock'), 'bad', p.id);
    }
  }

  _loseLife(p) {
    if (p.status !== 'playing') return;
    p.lives = Math.max(0, p.lives - 1);
    if (p.lives > 0) return;
    p.status = 'out';
    p.outTime = this.elapsed;
    if (p.board) {
      p.board.frozen = true;
      if (p.board.active) p.board.removePiece(p.board.active, 'removed');
    }
    this.toast(t('eliminated'), 'bad', p.id);
  }

  // Placed piece whose highest point is the tower top.
  _topPiece(board) {
    let best = null;
    let bestTop = -Infinity;
    for (const p of board.placedOrder) {
      if (p.state !== 'placed') continue;
      const y = pieceTop(p);
      if (y > bestTop) {
        bestTop = y;
        best = p;
      }
    }
    return best;
  }

  _checkEnd() {
    if (this.over) return;
    if (this.mode === 'race') {
      const finished = this.players.filter((p) => p.status === 'finished');
      if (finished.length) this._end();
      return;
    }
    const playing = this.players.filter((p) => p.status === 'playing');
    if (this.players.length === 1 ? playing.length === 0 : playing.length <= 1) this._end();
  }

  _ranked() {
    const list = this.players.slice();
    if (this.mode === 'race') {
      return list.sort((a, b) => {
        const fa = a.finishTime ?? Infinity;
        const fb = b.finishTime ?? Infinity;
        if (fa !== fb) return fa - fb;
        return this.heightOf(b) - this.heightOf(a);
      });
    }
    const survivedFor = (p) => (p.status === 'out' ? p.outTime ?? 0 : Infinity);
    return list.sort((a, b) => survivedFor(b) - survivedFor(a) || this.heightOf(b) - this.heightOf(a));
  }

  _end() {
    this.over = true;
    for (const p of this.players) if (p.board) p.board.frozen = true;
    const ranked = this._ranked();
    const winner = ranked[0];
    const me = this.local;
    let title;
    let detail;
    if (this.mode === 'survival' && this.players.length === 1) {
      title = t('youLose');
      detail = t('survived', { time: fmtTime(me?.outTime ?? this.elapsed) });
    } else {
      title = winner === me ? t('youWin') : t('youLose');
      detail = t('winnerIs', { name: winner.name });
    }
    const ranking = ranked.map((p, i) => {
      let info;
      if (this.mode === 'race') {
        info = p.status === 'finished' ? `${t('finished')} ${fmtTime(p.finishTime)}` : `${this.heightOf(p).toFixed(1)}`;
      } else {
        info = p.status === 'out' ? `${t('eliminated')} ${fmtTime(p.outTime ?? 0)}` : fmtTime(this.elapsed);
      }
      return `${i + 1}. ${p.name} — ${info}`;
    });
    this.emit('end', { title, detail, ranking });
  }

  // Remote players (T9 online): state is pushed from the network, never simulated.
  setRemoteState(playerId, { snap, status, height, lives } = {}) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || p.board) return;
    if (snap !== undefined) p.snapshot = snap;
    if (height != null) p.height = height;
    else if (snap?.height != null) p.height = snap.height;
    if (lives != null) p.lives = lives;
    if (status && status !== p.status && p.status === 'playing') {
      p.status = status;
      if (status === 'finished') p.finishTime = this.elapsed;
      if (status === 'out') p.outTime = this.elapsed;
    }
  }

  overlayFor(player) {
    const o = { dead: player?.status === 'out' };
    if (this.mode === 'race') {
      o.goalY = this.goalHeight;
      o.goalLabel = t('goal');
    } else {
      o.limitY = this.limitHeight;
      o.limitLabel = t('limit');
    }
    const b = player?.board;
    const fx = b?.fx;
    if (fx) {
      o.mist = fx.mistUntil != null && fx.mistUntil > b.time;
      o.grass = fx.grass && fx.grass.until > b.time ? fx.grass.ids : [];
    }
    return o;
  }

  offerFor() {
    return null; // magic offers arrive in T9
  }

  control(action, arg) {
    const b = this.local?.board;
    if (!b || this.over || this.local.status !== 'playing') return;
    if (action === 'left') b.move(-1);
    else if (action === 'right') b.move(1);
    else if (action === 'rotate') b.rotate(1);
    else if (action === 'rotateCcw') b.rotate(-1);
    else if (action === 'drop') b.setSoftDrop(arg);
  }
}

function pieceTop(piece) {
  const xf = piece.body.getTransform();
  let top = -Infinity;
  const aabb = new AABB();
  for (let f = piece.body.getFixtureList(); f; f = f.getNext()) {
    f.getShape().computeAABB(aabb, xf, 0);
    top = Math.max(top, aabb.upperBound.y);
  }
  return top;
}
