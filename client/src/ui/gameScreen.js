// Game screen: owns the render loop, the HUD, rival panels and input routing.
import { BoardView, drawPreview } from '../render/renderer.js';
import { Input } from '../input.js';
import { t } from '../i18n.js';
import { isDark } from '../game/spells.js';
import { rivalTagInfo } from './rivalTag.js';
import { isSoloLayout, magicSlot, rivalRenderDt, zoomedRivalAfterTap } from './layout.js';

const $ = (id) => document.getElementById(id);

// Rivals are drawn zoomed further out than the player's own well, so the own
// tower always looks bigger (S21).
const RIVAL_VIEW = { minWide: 24, minTall: 46 };

function fmtTime(s) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${ss}`;
}

export class GameScreen {
  constructor({ onQuit, onAgain }) {
    this.onQuit = onQuit;
    this.onAgain = onAgain;
    this.match = null;
    this.raf = 0;
    this.paused = false;
    // hudTop: on portrait screens the classic well starts below the HUD stack (S47).
    this.mainView = new BoardView($('main-canvas'), { hudTop: 200 });
    this.rivalViews = new Map();
    this.input = new Input({
      left: () => this.match?.control('left'),
      right: () => this.match?.control('right'),
      rotate: () => this.match?.control('rotate'),
      rotateCcw: () => this.match?.control('rotateCcw'),
      drop: (on) => this.match?.control('drop', on),
      magic1: () => this.match?.castMagic?.(0),
      magic2: () => this.match?.castMagic?.(1),
      pause: () => this.togglePause(),
    });
    this.input.enabled = false;
    this.input.bindButtons($('touch-controls'));
    this.input.bindButtons($('magic'));
    this.input.bindButtons(document.querySelector('.hud'));
    this.input.bindGestures($('main-canvas')); // extra: tap rotates, drag moves
    $('btn-resume').onclick = () => this.togglePause(false);
    $('btn-quit').onclick = () => this.quit();
    $('btn-menu').onclick = () => this.quit();
    $('btn-again').onclick = () => this.onAgain?.();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.match && !this.match.online) this.togglePause(true);
    });
  }

  start(match) {
    this.stop();
    this.match = match;
    this.paused = false;
    $('overlay-pause').classList.add('hidden');
    $('overlay-result').classList.add('hidden');
    $('magic').classList.add('hidden');
    $('magic').dataset.key = ''; // else the same offer (Puzzle Ivy) on the next match stays hidden
    $('toasts').innerHTML = '';
    this.mainView.camTop = null;
    this.buildRivals();
    // Solo: the own well takes the whole arena (S48). Classic: compact HUD (S49).
    document.querySelector('#screen-game .arena')?.classList.toggle('solo', isSoloLayout(match.players, match.local));
    $('screen-game').classList.toggle('classic', match.mode === 'classic');
    this.mainView.obstacles = null;
    this.placeMagic();
    match.on('toast', (text, kind, playerId) => {
      if (!playerId || playerId === match.local?.id) this.toast(text, kind);
    });
    match.on('end', (result) => this.showResult(result));
    this.input.enabled = true;
    this.last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.frame(dt);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    cancelAnimationFrame(this.raf);
    this.input.enabled = false;
    this.input.releaseAll();
    this.match?.dispose?.();
    this.match = null;
  }

  buildRivals() {
    const box = $('rivals');
    box.innerHTML = '';
    box.classList.remove('has-zoom');
    this.zoomedRival = null;
    this.rivalViews.clear();
    for (const p of this.match.players) {
      if (p === this.match.local) continue;
      const el = document.createElement('div');
      el.className = 'rival';
      // Tag: name + value (height, or block score in Puzzle, S44) + Survival
      // hearts (S54); badge: finished/out (S45).
      el.innerHTML = `<canvas class="pixel"></canvas><div class="tag"><span class="name"></span>` +
        `<b class="h"><span class="unit"></span> <span class="val"></span></b><span class="lives"></span></div>` +
        `<div class="badge hidden"></div>`;
      el.querySelector('.name').textContent = p.name;
      // Mobile: tap a rival to see its board big; tap again to close (CSS only
      // enlarges it on small/portrait screens).
      el.addEventListener('click', () => this.toggleRivalZoom(p.id));
      box.appendChild(el);
      this.rivalViews.set(p.id, { el, view: new BoardView(el.querySelector('canvas'), RIVAL_VIEW) });
    }
  }

  toggleRivalZoom(id) {
    this.zoomedRival = zoomedRivalAfterTap(this.zoomedRival, id);
    for (const [rid, rv] of this.rivalViews) rv.el.classList.toggle('zoomed', rid === this.zoomedRival);
    $('rivals').classList.toggle('has-zoom', this.zoomedRival != null);
  }

  // Magic cards sit at the top of the well on every screen (S26, L66, S52);
  // touch screens stack them vertically there (CSS). Kept as a hook so the
  // offer always lives in its original parent.
  placeMagic() {
    const slot = magicSlot({ touch: document.body.classList.contains('touch') });
    const box = $('magic');
    this.magicHome ??= box.parentElement; // original spot at the top of the well (S26)
    const parent = slot === 'well' ? this.magicHome : null;
    if (parent && box.parentElement !== parent) parent.appendChild(box);
  }

  // Rects (CSS px, relative to the main canvas) of the HUD column, the next
  // piece and the rivals (a column over the well on mobile; outside the canvas
  // on desktop, where it has no effect), so the classic well avoids them (S49).
  measureObstacles() {
    const base = $('main-canvas').getBoundingClientRect();
    const out = [];
    for (const el of [document.querySelector('#screen-game .hud'), $('next-canvas'), $('rivals')]) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) {
        out.push({ left: r.left - base.left, top: r.top - base.top, right: r.right - base.left, bottom: r.bottom - base.top });
      }
    }
    return out;
  }

  frame(dt) {
    const m = this.match;
    if (!m) return;
    if (!this.paused || m.online) m.update(dt);
    const me = m.local;
    if (m.mode === 'classic') this.mainView.obstacles = this.measureObstacles();
    if (me?.snapshot) {
      this.mainView.render(me.snapshot, m.overlayFor(me), dt);
      $('hud-height').textContent = me.snapshot.height.toFixed(1);
      if (this.lastNext !== me.snapshot.nextKind) {
        this.lastNext = me.snapshot.nextKind;
        drawPreview($('next-canvas'), me.snapshot.nextKind);
      }
    }
    // Classic timed games count down the time left (S47.3).
    const left = m.timeLeft?.() ?? null;
    $('hud-time').textContent = fmtTime(left ?? m.elapsed);
    const timeKey = left == null ? 'time' : 'timeLeft';
    const timeLabel = $('hud-time-label');
    if (timeLabel && timeLabel.dataset.i18n !== timeKey) {
      timeLabel.dataset.i18n = timeKey; // keeps the language switch working
      timeLabel.textContent = t(timeKey);
    }
    // Classic: points, lines and level instead of the tower height (S47).
    const classic = m.mode === 'classic';
    $('hud-height-wrap')?.classList.toggle('hidden', classic);
    for (const id of ['hud-points-wrap', 'hud-lines-wrap', 'hud-level-wrap']) $(id)?.classList.toggle('hidden', !classic);
    if (classic && me?.snapshot) {
      $('hud-points').textContent = String(me.finalScore ?? me.snapshot.score ?? 0);
      $('hud-lines').textContent = String(me.snapshot.lines ?? 0);
      $('hud-level').textContent = String(me.snapshot.level ?? 0);
    }
    // Puzzle: live score (landed - lost pieces).
    const puzzle = m.mode === 'puzzle';
    $('hud-score-wrap').classList.toggle('hidden', !puzzle);
    if (puzzle && me) $('hud-score').textContent = String(me.finalScore ?? me.score ?? 0);
    const lives = $('hud-lives');
    if (me && me.lives != null) {
      const key = `${me.lives}/${me.maxLives}`;
      if (lives.dataset.key !== key) {
        lives.dataset.key = key;
        lives.innerHTML = '';
        for (let i = 0; i < me.maxLives; i++) {
          const s = document.createElement('span');
          s.className = i < me.lives ? 'full' : 'empty';
          s.textContent = '♥';
          lives.appendChild(s);
        }
      }
    } else if (lives.dataset.key) {
      lives.dataset.key = '';
      lives.innerHTML = '';
    }
    // Rival boards at 30 fps (rivalRenderDt); their tags every frame (cached).
    this.frameNo = (this.frameNo || 0) + 1;
    let rivalIndex = 0;
    for (const p of m.players) {
      const rv = this.rivalViews.get(p.id);
      if (!rv || !p.snapshot) continue;
      const rdt = rivalRenderDt(rv, this.frameNo, rivalIndex++, dt);
      if (rdt != null) rv.view.render(p.snapshot, m.overlayFor(p), rdt);
      this.updateRivalTag(rv, p);
    }
    this.updateMagic();
  }

  updateRivalTag(rv, p) {
    const info = rivalTagInfo(p, this.match.mode);
    const lives = info.lives;
    const key = `${info.label}|${info.value}|${info.state}|${info.stateText}|${lives ? `${lives.current}/${lives.max}` : ''}`;
    if (rv.key === key) return;
    rv.key = key;
    rv.el.querySelector('.unit').textContent = info.label;
    rv.el.querySelector('.val').textContent = info.value;
    rv.el.classList.toggle('out', info.state === 'out');
    rv.el.classList.toggle('finished', info.state === 'finished');
    const badge = rv.el.querySelector('.badge');
    badge.textContent = info.state === 'finished' ? `✓ ${info.stateText}` : info.state === 'out' ? `✕ ${info.stateText}` : '';
    badge.classList.toggle('hidden', info.state === 'playing');
    // Survival hearts (S54): full = lives left, empty = lost.
    const hearts = rv.el.querySelector('.lives');
    hearts.innerHTML = '';
    for (let i = 0; lives && i < lives.max; i++) {
      const s = document.createElement('span');
      s.className = i < lives.current ? 'full' : 'empty';
      s.textContent = '♥';
      hearts.appendChild(s);
    }
  }

  updateMagic() {
    const offer = this.match.offerFor?.(this.match.local);
    const box = $('magic');
    const key = offer ? offer.join('|') : '';
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.classList.toggle('hidden', !offer);
    if (offer) {
      // Label and colour each card by its spell type (solo offers two light spells).
      // One-element offers (Puzzle: Ivy only) hide the second card.
      for (const [id, spell] of [['spell-light', offer[0]], ['spell-dark', offer[1]]]) {
        const card = $(id).closest('.spell');
        card.classList.toggle('hidden', !spell);
        if (!spell) continue;
        const dark = isDark(spell);
        card.classList.toggle('dark', dark);
        card.classList.toggle('light', !dark);
        card.querySelector('small').textContent = t(dark ? 'dark' : 'light');
        $(id).textContent = t(`spell_${spell}`);
      }
    }
  }

  toast(text, kind = '') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 2300);
  }

  togglePause(force) {
    if (!this.match || this.match.over) return;
    if (this.match.online) return; // online matches cannot pause
    this.paused = force ?? !this.paused;
    this.input.releaseAll();
    $('overlay-pause').classList.toggle('hidden', !this.paused);
  }

  showResult({ title, detail, ranking }) {
    this.input.enabled = false;
    this.input.releaseAll();
    $('result-title').textContent = title;
    $('result-detail').textContent = detail || '';
    const ol = $('result-ranking');
    ol.innerHTML = '';
    for (const line of ranking || []) {
      const li = document.createElement('li');
      li.textContent = line;
      ol.appendChild(li);
    }
    $('btn-again').classList.toggle('hidden', !!this.match?.online);
    setTimeout(() => $('overlay-result').classList.remove('hidden'), 600);
  }

  quit() {
    this.stop();
    $('overlay-pause').classList.add('hidden');
    $('overlay-result').classList.add('hidden');
    this.onQuit?.();
  }
}
