import '@fontsource/press-start-2p/400.css';
import './style.css';
import { applyI18n, getLang, setLang, t } from './i18n.js';
import { Match } from './game/match.js';
import { GameScreen } from './ui/gameScreen.js';
import { randomSeed } from '../../shared/rng.js';
import { registerPWA } from './pwa.js';
import { initOnline } from './online.js';
import { createAudio, attachMatchSounds } from './audio.js';
import { bindEndChoice } from './ui/endChoice.js';

const $ = (id) => document.getElementById(id);

export function show(name) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === `screen-${name}`));
}

function selectIn(container, attr, onPick) {
  container.querySelectorAll(`[data-${attr}]`).forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll(`[data-${attr}]`).forEach((b) => b.classList.toggle('selected', b === btn));
      onPick(btn.dataset[attr]);
    });
  });
}

// timeLimit: Classic end condition in seconds, or null = until the limit (S47.3).
const setup = { mode: 'race', bots: 1, timeLimit: null };

let online = null;

const game = new GameScreen({
  onQuit: () => { if (!online?.handleQuit()) show('menu'); },
  onAgain: () => startLocal(),
});

// Sound (S42): every match (local here, online in online.js) goes through
// game.start, and every start/quit through game.stop, so the listener is
// attached per match instance and detached on the next start or quit.
const audio = createAudio();
let detachSounds = null;
const baseStart = game.start.bind(game);
const baseStop = game.stop.bind(game);
game.stop = () => {
  detachSounds?.();
  detachSounds = null;
  baseStop();
};
game.start = (match) => {
  baseStart(match);
  detachSounds = attachMatchSounds(match, audio.play, { isPaused: () => game.paused });
};

function renderSoundButtons() {
  const key = audio.isMuted() ? 'soundOff' : 'soundOn';
  for (const id of ['btn-sound', 'btn-sound-pause']) {
    const btn = $(id);
    if (!btn) continue;
    btn.dataset.i18n = key; // keeps the language switch working
    btn.textContent = t(key);
    btn.setAttribute('aria-pressed', String(!audio.isMuted()));
  }
}

function initSound() {
  // Autoplay policy: the AudioContext is created/resumed only by a user gesture.
  const unlock = () => audio.unlock();
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  for (const id of ['btn-sound', 'btn-sound-pause']) {
    $(id)?.addEventListener('click', () => {
      audio.unlock();
      audio.toggleMuted();
      renderSoundButtons();
      audio.play('toggle');
    });
  }
  renderSoundButtons();
}

export function startLocal() {
  const players = [{ id: 'me', name: t('you'), type: 'local' }];
  for (let i = 1; i <= setup.bots; i++) players.push({ id: `bot${i}`, name: t('bot', { n: i }), type: 'bot' });
  show('game');
  const timeLimit = setup.mode === 'classic' ? setup.timeLimit : null;
  game.start(new Match({ mode: setup.mode, seed: randomSeed(), players, timeLimit }));
}

function init() {
  document.documentElement.lang = getLang();
  applyI18n(document);
  initSound();
  const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  document.body.classList.toggle('touch', touch);
  window.addEventListener('touchstart', () => document.body.classList.add('touch'), { once: true });

  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => show(b.dataset.go)));
  selectIn($('mode-choice'), 'mode', (m) => {
    setup.mode = m;
    $('end-choice').classList.toggle('hidden', m !== 'classic');
  });
  bindEndChoice($('end-choice'), (v) => (setup.timeLimit = v), setup.timeLimit);
  selectIn($('bots-choice'), 'bots', (n) => (setup.bots = Number(n)));
  selectIn($('lang-choice'), 'lang', (l) => setLang(l));
  $('lang-choice').querySelector(`[data-lang="${getLang()}"]`)?.classList.add('selected');
  $('btn-start-local').addEventListener('click', startLocal);

  // Mobile mode picker (S29): an arrow selects the previous/next mode card by
  // clicking it, so the setup and lobby handlers stay the single source of truth.
  document.querySelectorAll('.mode-arrow').forEach((arrow) => {
    arrow.addEventListener('click', () => {
      const cards = [...arrow.parentElement.querySelectorAll('[data-mode]')];
      const i = Math.max(0, cards.findIndex((c) => c.classList.contains('selected')));
      cards[(i + Number(arrow.dataset.dir) + cards.length) % cards.length].click();
    });
  });
  online = initOnline({ game, show });

  const install = $('btn-install');
  registerPWA({
    onInstallable: (prompt) => {
      install.classList.remove('hidden');
      install.onclick = async () => {
        await prompt();
        install.classList.add('hidden');
      };
    },
    onInstalled: () => install.classList.add('hidden'),
  });
}

init();

// Dev-only hook for automated QA (hidden tabs throttle requestAnimationFrame).
if (import.meta.env.DEV) window.__tetris = { game, show, setup };
