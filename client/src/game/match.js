// A match groups every player's tower and applies the game-mode rules.
import { Board } from './board.js';

export class Match {
  constructor({ mode = 'race', seed = 1, players = [{ id: 'me', name: 'You', type: 'local' }] } = {}) {
    this.mode = mode;
    this.seed = seed;
    this.elapsed = 0;
    this.over = false;
    this.listeners = {};
    this.players = players.map((p) => ({
      ...p,
      board: p.type === 'remote' ? null : new Board({ seed }),
      snapshot: null,
      status: 'playing',
    }));
    this.local = this.players.find((p) => p.type === 'local');
  }

  on(event, fn) {
    (this.listeners[event] ||= []).push(fn);
  }

  emit(event, ...args) {
    for (const fn of this.listeners[event] || []) fn(...args);
  }

  update(dt) {
    if (this.over) return;
    this.elapsed += dt;
    for (const p of this.players) {
      if (p.board) {
        p.board.step(dt);
        p.snapshot = p.board.snapshot();
      }
    }
  }

  overlayFor() {
    return {};
  }

  offerFor() {
    return null;
  }

  control(action, arg) {
    const b = this.local?.board;
    if (!b || this.local.status !== 'playing') return;
    if (action === 'left') b.move(-1);
    else if (action === 'right') b.move(1);
    else if (action === 'rotate') b.rotate(1);
    else if (action === 'rotateCcw') b.rotate(-1);
    else if (action === 'drop') b.setSoftDrop(arg);
  }
}
