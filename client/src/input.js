// Keyboard + touch input mapped to game actions. Horizontal moves auto-repeat
// while held (DAS) on both keyboard and on-screen buttons.

const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'rotate', KeyW: 'rotate', KeyX: 'rotate',
  KeyZ: 'rotateCcw',
  ArrowDown: 'drop', KeyS: 'drop',
  Digit1: 'magic1', KeyQ: 'magic1', Numpad1: 'magic1',
  Digit2: 'magic2', KeyE: 'magic2', Numpad2: 'magic2',
  Escape: 'pause', KeyP: 'pause',
};

const DAS_DELAY = 170;
const DAS_REPEAT = 55;

export class Input {
  // handlers: { left, right, rotate, rotateCcw, drop(on), magic1, magic2, pause }
  constructor(handlers) {
    this.handlers = handlers;
    this.repeat = {};
    this.enabled = true;
    this._down = (e) => this.onKey(e, true);
    this._up = (e) => this.onKey(e, false);
    window.addEventListener('keydown', this._down);
    window.addEventListener('keyup', this._up);
    window.addEventListener('blur', () => this.releaseAll());
  }

  fire(action, on = true) {
    if (!this.enabled && action !== 'pause') return;
    const h = this.handlers[action];
    if (!h) return;
    if (action === 'drop') h(on);
    else if (on) h();
  }

  press(action) {
    if (action === 'left' || action === 'right') {
      if (this.repeat[action]) return;
      this.fire(action);
      const timer = { id: null };
      timer.id = setTimeout(function tick(self) {
        self.fire(action);
        timer.id = setTimeout(tick, DAS_REPEAT, self);
      }, DAS_DELAY, this);
      this.repeat[action] = timer;
    } else if (action === 'drop') {
      this.fire('drop', true);
    } else {
      this.fire(action);
    }
  }

  release(action) {
    if (this.repeat[action]) {
      clearTimeout(this.repeat[action].id);
      delete this.repeat[action];
    }
    if (action === 'drop') this.fire('drop', false);
  }

  releaseAll() {
    for (const a of Object.keys(this.repeat)) this.release(a);
    this.fire('drop', false);
  }

  onKey(e, down) {
    const action = KEYMAP[e.code];
    if (!action) return;
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    e.preventDefault();
    if (down) {
      if (e.repeat) return; // we handle repetition ourselves
      this.press(action);
    } else {
      this.release(action);
    }
  }

  // Wire buttons carrying data-action="left|right|rotate|drop|..." (touch + mouse).
  bindButtons(root) {
    root.querySelectorAll('[data-action]').forEach((btn) => {
      const action = btn.dataset.action;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture?.(e.pointerId);
        btn.classList.add('pressed');
        this.press(action);
      });
      const up = (e) => {
        e.preventDefault();
        btn.classList.remove('pressed');
        this.release(action);
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  // Gestures on the play canvas: tap rotates, horizontal drag moves in
  // half-block steps, a downward drag holds the soft drop.
  bindGestures(el) {
    let start = null;
    let stepped = 0;
    const STEP_PX = 22;
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      start = { x: e.clientX, y: e.clientY, t: performance.now() };
      stepped = 0;
    });
    el.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const steps = Math.trunc(dx / STEP_PX);
      while (stepped < steps) { this.fire('right'); stepped++; }
      while (stepped > steps) { this.fire('left'); stepped--; }
      if (e.clientY - start.y > 40 && Math.abs(dx) < 30) this.fire('drop', true);
    });
    const end = (e) => {
      if (!start) return;
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (moved < 10 && performance.now() - start.t < 300) this.fire('rotate');
      this.fire('drop', false);
      start = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  destroy() {
    this.releaseAll();
    window.removeEventListener('keydown', this._down);
    window.removeEventListener('keyup', this._up);
  }
}
