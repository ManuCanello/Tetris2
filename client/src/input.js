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
        try { btn.setPointerCapture?.(e.pointerId); } catch { /* optional */ }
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

  // Touch gestures (the only mobile controls): horizontal drag moves the piece in
  // half-block steps, a tap rotates it, a downward swipe holds the fast drop.
  // Bound to the whole play area; touches that start on a button (magic cards,
  // pause) are left to the button.
  bindGestures(el) {
    let start = null;
    let stepped = 0;
    let dropping = false;
    const STEP_PX = 22;
    const SWIPE_DOWN_PX = 36;
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || e.target.closest?.('button')) return;
      e.preventDefault();
      start = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
      try {
        el.setPointerCapture?.(e.pointerId); // keep receiving moves outside the well
      } catch {
        /* capture is optional; gestures still work without it */
      }
      stepped = 0;
      dropping = false;
    });
    el.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!dropping) {
        const steps = Math.trunc(dx / STEP_PX);
        while (stepped < steps) { this.fire('right'); stepped++; }
        while (stepped > steps) { this.fire('left'); stepped--; }
      }
      if (!dropping && dy > SWIPE_DOWN_PX && Math.abs(dy) > Math.abs(dx) * 1.5) {
        dropping = true;
        this.fire('drop', true);
      }
    });
    const end = (e) => {
      if (!start || e.pointerId !== start.id) return;
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (moved < 12 && performance.now() - start.t < 300) this.fire('rotate');
      if (dropping) this.fire('drop', false);
      start = null;
      dropping = false;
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
