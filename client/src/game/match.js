// A match groups every player's tower and applies the game-mode rules
// (Race: reach and hold the goal line; Survival: lives, limit line, speed-up),
// hands out magic offers, drives bots and Auto Build pieces, and exposes the
// online hooks (castRemote, localState, localResult, finishOnline).
import { AABB, Vec2 } from 'planck';
import { Board, BASE_FALL_SPEED } from './board.js';
import { Bot, planPlacement } from './bot.js';
import { castSpell, LIGHT, DARK, isDark } from './spells.js';
import { mulberry32 } from '../../../shared/rng.js';
import { t } from '../i18n.js';

export const GOAL_HOLD = 3; // seconds the tower must stay settled at the goal
export const LIMIT_HOLD = 2; // seconds above the limit before losing a life
export const MAX_LIVES = 3;
export const SPEEDUP_PERIOD = 30; // survival: +10 % fall speed every period
export const SPEEDUP_STEP = 0.1;
export const MAGIC_EVERY = 7; // landed pieces per magic opportunity
export const SUPER_DUPER_CHANCE = 0.04;
export const SUPER_CHANCE = 0.1;
export const STATE_INTERVAL = 0.1; // online: localState at most 10/s
const BOT_MAGIC_DELAY = [1, 3]; // seconds before a bot takes its offer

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
    online = false,
  } = {}) {
    this.online = !!online;
    this.rand = mulberry32((seed ^ 0x9e3779b9) >>> 0); // offers and spell randomness
    this.lastStateAt = null;
    this.mode = mode;
    this.seed = seed;
    this.goalHeight = goalHeight;
    this.limitHeight = limitHeight;
    this.elapsed = 0;
    this.over = false;
    this.listeners = {};
    const survival = mode === 'survival';
    this.players = players.map((p, i) => {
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
        landedCount: 0,
        offer: null,
        magicDelay: null,
        autoPiece: null,
        resultSent: false,
        bot: null,
      };
      if (player.board) {
        player.baseFallSpeed = player.board.fallSpeed;
        player.board.on('lost', () => this._onLost(player));
        player.board.on('landed', () => this._onLanded(player));
      }
      if (player.type === 'bot' && player.board) {
        player.bot = new Bot(player.board, {
          level: p.level || 'normal',
          rand: mulberry32((seed + 7919 * (i + 1)) >>> 0),
        });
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
      if (p.status === 'playing') {
        this._autoBuild(p);
        if (p.bot && !p.autoPiece) p.bot.update(dt);
        if (p.bot && p.offer) this._botMagic(p, dt);
      }
      p.board.step(dt);
      p.height = p.board.getTowerHeight();
      p.snapshot = p.board.snapshot();
      if (p.status !== 'playing') continue;
      if (this.mode === 'race') this._raceRules(p, dt);
      else this._survivalRules(p, dt);
    }
    if (this.online) this._onlineSync();
    else this._checkEnd();
  }

  // ---- magic --------------------------------------------------------------

  _onLanded(p) {
    if (this.over || p.status !== 'playing') return;
    p.landedCount++;
    if (p.landedCount % MAGIC_EVERY === 0 && !p.offer) this.grantOffer(p);
  }

  // Rivals of `p` that are still playing.
  _rivals(p) {
    return this.players.filter((x) => x !== p && x.status === 'playing');
  }

  _darkTarget(p) {
    let best = null;
    for (const r of this._rivals(p)) if (!best || this.heightOf(r) > this.heightOf(best)) best = r;
    return best;
  }

  _pick(list) {
    return list[Math.min(list.length - 1, Math.floor(this.rand() * list.length))];
  }

  // [light, dark]; solo (no rival playing): two distinct light spells.
  _rollOffer(p) {
    const light = this._pick(LIGHT);
    if (!this._rivals(p).length) return [light, this._pick(LIGHT.filter((s) => s !== light))];
    const r = this.rand();
    let dark;
    if (r < SUPER_DUPER_CHANCE) dark = 'superDuper';
    else if (r < SUPER_DUPER_CHANCE + SUPER_CHANCE) dark = 'super';
    else dark = this._pick(DARK);
    return [light, dark];
  }

  // Give `player` a pending offer (rolled when not supplied). One at a time.
  grantOffer(player, offer) {
    if (!player) return null;
    player.offer = offer ? offer.slice() : this._rollOffer(player);
    player.magicDelay = null;
    if (player === this.local) this.toast(t('magicReady'), 'good', player.id);
    return player.offer;
  }

  offerFor(player) {
    return player?.offer ?? null;
  }

  castMagic(index) {
    return this._cast(this.local, index);
  }

  _cast(p, index) {
    if (!p || !p.board || this.over || p.status !== 'playing' || !p.offer) return false;
    const name = p.offer[index];
    if (!name) return false;
    p.offer = null;
    p.magicDelay = null;
    const spell = t(`spell_${name}`);
    if (!isDark(name)) {
      castSpell(p.board, name, { rand: this.rand, onLife: () => this._gainLife(p) });
      p.snapshot = p.board.snapshot();
    } else {
      const target = this._darkTarget(p);
      if (target?.board) {
        castSpell(target.board, name, { rand: this.rand });
        target.snapshot = target.board.snapshot();
        if (target === this.local) this.toast(t('spellCastOnYou', { name: p.name, spell }), 'bad', target.id);
      } else if (target) {
        this.emit('castRemote', target.id, name);
      }
    }
    this.toast(t('youCast', { spell }), 'good', p.id);
    return true;
  }

  // Extra Life heart touched: +1 life up to the maximum (Survival only).
  _gainLife(p) {
    if (this.over || p.status !== 'playing') return;
    if (this.mode === 'survival' && p.lives < p.maxLives) p.lives++;
    this.toast(t('spell_extraLife'), 'good', p.id);
  }

  _botMagic(p, dt) {
    if (p.magicDelay == null) {
      const [lo, hi] = BOT_MAGIC_DELAY;
      p.magicDelay = lo + (hi - lo) * this.rand();
    }
    p.magicDelay -= dt;
    if (p.magicDelay > 1e-9) return;
    const rival = this._darkTarget(p);
    const choice = p.bot.chooseMagic(p.offer, {
      myHeight: this.heightOf(p),
      rivalHeight: rival ? this.heightOf(rival) : null,
      lives: p.lives,
    });
    this._cast(p, choice < 0 ? 0 : choice);
  }

  // A light spell received from the network never applies; dark spells hit
  // the local board.
  applyIncomingSpell(spell, fromName) {
    const me = this.local;
    if (!me?.board || this.over || me.status !== 'playing' || !isDark(spell)) return false;
    castSpell(me.board, spell, { rand: this.rand });
    me.snapshot = me.board.snapshot();
    this.toast(t('spellCastOnYou', { name: fromName, spell: t(`spell_${spell}`) }), 'bad', me.id);
    return true;
  }

  // ---- Auto Build -----------------------------------------------------------

  // Auto Build pieces are planned, aligned at once and soft-dropped.
  _autoBuild(p) {
    const b = p.board;
    const a = b.active;
    if (p.autoPiece && p.autoPiece !== a) {
      p.autoPiece = null;
      b.setSoftDrop(false);
    }
    if (!a || !a.mods.auto || p.autoPiece === a) return;
    p.autoPiece = a;
    const plan = planPlacement(b);
    if (plan) {
      for (let r = 0; r < plan.rotations; r++) if (!b.rotate(1)) break;
      const y = a.body.getPosition().y;
      const angle = a.body.getAngle();
      if (b.canPlace(a, Vec2(plan.x, y), angle)) {
        a.body.setTransform(Vec2(plan.x, y), angle);
      } else {
        for (let i = 0; i < 40; i++) {
          const dx = plan.x - a.body.getPosition().x;
          if (Math.abs(dx) < 0.25 || !b.move(Math.sign(dx))) break;
        }
      }
    }
    b.setSoftDrop(true);
  }

  // ---- online -------------------------------------------------------------

  _onlineSync() {
    const me = this.local;
    if (!me?.board) return;
    if (!me.resultSent && me.status !== 'playing') {
      me.resultSent = true;
      this.emit('localResult', {
        status: me.status,
        time: me.status === 'finished' ? me.finishTime : me.outTime,
      });
    }
    if (this.lastStateAt == null || this.elapsed - this.lastStateAt >= STATE_INTERVAL - 1e-9) {
      this.lastStateAt = this.elapsed;
      this.emit('localState', { snap: me.snapshot, height: me.height, lives: me.lives, status: me.status });
    }
  }

  // The server decided the end: resolve ids to names and emit 'end' once.
  finishOnline({ winnerId, ranking = [] } = {}) {
    if (this.over) return;
    this.over = true;
    for (const p of this.players) if (p.board) p.board.frozen = true;
    const byId = (id) => this.players.find((p) => p.id === id);
    const ids = ranking.length ? ranking : this._ranked().map((p) => p.id);
    const winner = byId(winnerId) ?? byId(ids[0]);
    const title = winner && winner === this.local ? t('youWin') : t('youLose');
    const detail = winner ? t('winnerIs', { name: winner.name }) : '';
    const lines = ids.map((id, i) => {
      const p = byId(id);
      return p ? `${i + 1}. ${p.name} — ${this._info(p)}` : `${i + 1}. ${id}`;
    });
    this.emit('end', { title, detail, ranking: lines });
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
    const ranking = ranked.map((p, i) => `${i + 1}. ${p.name} — ${this._info(p)}`);
    this.emit('end', { title, detail, ranking });
  }

  _info(p) {
    if (this.mode === 'race') {
      return p.status === 'finished' ? `${t('finished')} ${fmtTime(p.finishTime)}` : `${this.heightOf(p).toFixed(1)}`;
    }
    return p.status === 'out' ? `${t('eliminated')} ${fmtTime(p.outTime ?? 0)}` : fmtTime(this.elapsed);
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
    // Snapshot fx works for local, bot and remote boards alike.
    const fx = player?.snapshot?.fx;
    o.mist = !!fx?.mist;
    o.grass = Array.isArray(fx?.grass) ? fx.grass : [];
    return o;
  }

  control(action, arg) {
    const b = this.local?.board;
    if (!b || this.over || this.local.status !== 'playing') return;
    if (b.active?.mods.auto) return; // Auto Build pieces place themselves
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
