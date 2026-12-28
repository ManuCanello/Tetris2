// Tiny i18n: Spanish and English dictionaries, `t(key, vars)` and
// `data-i18n` attribute binding for static markup.

const DICT = {
  es: {
    title: 'Tetris²',
    subtitle: 'Torres de magos',
    play: 'Jugar',
    modeRace: 'Carrera',
    modeRaceDesc: 'Sé el primero en llegar a la meta.',
    modeSurvival: 'Supervivencia',
    modeSurvivalDesc: 'Que tu torre aguante más que las demás.',
    modePuzzle: 'Puzzle',
    modePuzzleDesc: 'Llegá al límite sumando la mayor cantidad de piezas.',
    modeClassic: 'Clásico',
    modeClassicDesc: 'Tetris de siempre: hacé líneas y sumá más puntos.',
    points: 'Puntos',
    lines: 'Líneas',
    level: 'Nivel',
    toppedOut: '¡Llegaste al tope!',
    timeUp: '¡Tiempo!',
    endCondition: 'Fin de la partida',
    untilLimit: 'Hasta el límite',
    byTime: 'Por tiempo',
    minutes: '{n} min',
    timeLeft: 'Queda',
    limit: 'LÍMITE',
    pieces: 'Piezas',
    scenario_classic: 'Base clásica',
    scenario_narrow: 'Base angosta',
    scenario_step: 'Escalón',
    scenario_valley: 'Valle',
    scenario_pillars: 'Pilares',
    opponents: 'Rivales',
    solo: 'Solo',
    bots: 'Bots',
    online: 'Online',
    start: 'Empezar',
    back: 'Volver',
    settings: 'Ajustes',
    language: 'Idioma',
    soundOn: 'Sonido: SÍ',
    soundOff: 'Sonido: NO',
    howToPlay: 'Cómo jugar',
    howToText:
      'Mové la pieza con ← → o A D, rotá con ↑ / X (Z al revés) y bajá rápido con ↓. ' +
      'Las piezas tienen física: se deslizan, se inclinan y caen. ' +
      'Cada cierto número de piezas ganás magia: 1 = magia blanca para tu torre, 2 = magia oscura para un rival. ' +
      'En el celular usá los botones de abajo.',
    height: 'Altura',
    goal: 'META',
    lives: 'Vidas',
    next: 'Siguiente',
    time: 'Tiempo',
    paused: 'Pausa',
    resume: 'Seguir',
    quit: 'Salir',
    youWin: '¡Ganaste!',
    youLose: 'Perdiste',
    winnerIs: 'Ganó {name}',
    survived: 'Sobreviviste {time}',
    playAgain: 'Otra vez',
    menu: 'Menú',
    magicReady: '¡Magia lista!',
    light: 'Blanca',
    dark: 'Oscura',
    you: 'Vos',
    bot: 'Bot {n}',
    lifeLost: '¡Perdiste una vida!',
    createRoom: 'Crear sala',
    joinRoom: 'Unirse',
    roomCode: 'Código de sala',
    yourName: 'Tu nombre',
    waitingPlayers: 'Esperando jugadores…',
    players: 'Jugadores',
    hostStarts: 'El anfitrión elige el modo y empieza.',
    connecting: 'Conectando…',
    connectionLost: 'Se perdió la conexión',
    roomNotFound: 'Sala no encontrada',
    roomFull: 'La sala está llena',
    roomStarted: 'La partida ya empezó',
    eliminated: 'Eliminado',
    finished: 'Llegó',
    install: 'Instalar app',
    spellCastOnYou: '{name} te lanzó {spell}',
    youCast: 'Lanzaste {spell}',
    spell_petrify: 'Petrificar',
    spell_ivy: 'Enredadera',
    spell_towerPiece: 'Plataforma',
    spell_extraLife: 'Vida extra',
    spell_undo: 'Deshacer',
    spell_large: 'Gigante',
    spell_mystery: 'Misterio',
    spell_slowDown: 'Globo',
    spell_fastBrick: 'Caída rápida',
    spell_iceBrick: 'Hielo',
    spell_autoRotate: 'Autorrotación',
    spell_noRotate: 'Cadenas',
    spell_bubble: 'Burbuja',
    spell_ghosts: 'Fantasmas',
    spell_mist: 'Niebla',
    spell_grass: 'Vegetación',
    spell_super: 'Súper',
    spell_superDuper: 'Súper Dúper',
  },
  en: {
    title: 'Tetris²',
    subtitle: 'Wizard towers',
    play: 'Play',
    modeRace: 'Race',
    modeRaceDesc: 'Be the first to reach the finish line.',
    modeSurvival: 'Survival',
    modeSurvivalDesc: 'Keep your tower standing longer than the rest.',
    modePuzzle: 'Puzzle',
    modePuzzleDesc: 'Reach the limit using as many pieces as you can.',
    modeClassic: 'Classic',
    modeClassicDesc: 'Good old Tetris: clear lines and score the most points.',
    points: 'Points',
    lines: 'Lines',
    level: 'Level',
    toppedOut: 'Topped out!',
    timeUp: 'Time!',
    endCondition: 'Match end',
    untilLimit: 'Until the top',
    byTime: 'By time',
    minutes: '{n} min',
    timeLeft: 'Left',
    limit: 'LIMIT',
    pieces: 'Pieces',
    scenario_classic: 'Classic base',
    scenario_narrow: 'Narrow base',
    scenario_step: 'Step',
    scenario_valley: 'Valley',
    scenario_pillars: 'Pillars',
    opponents: 'Opponents',
    solo: 'Solo',
    bots: 'Bots',
    online: 'Online',
    start: 'Start',
    back: 'Back',
    settings: 'Settings',
    language: 'Language',
    soundOn: 'Sound: ON',
    soundOff: 'Sound: OFF',
    howToPlay: 'How to play',
    howToText:
      'Move the piece with ← → or A D, rotate with ↑ / X (Z counter-clockwise) and drop faster with ↓. ' +
      'Pieces have physics: they slide, tilt and fall. ' +
      'Every few pieces you earn magic: 1 = light magic for your tower, 2 = dark magic against a rival. ' +
      'On mobile use the buttons at the bottom.',
    height: 'Height',
    goal: 'GOAL',
    lives: 'Lives',
    next: 'Next',
    time: 'Time',
    paused: 'Paused',
    resume: 'Resume',
    quit: 'Quit',
    youWin: 'You win!',
    youLose: 'You lose',
    winnerIs: '{name} wins',
    survived: 'You survived {time}',
    playAgain: 'Play again',
    menu: 'Menu',
    magicReady: 'Magic ready!',
    light: 'Light',
    dark: 'Dark',
    you: 'You',
    bot: 'Bot {n}',
    lifeLost: 'You lost a life!',
    createRoom: 'Create room',
    joinRoom: 'Join',
    roomCode: 'Room code',
    yourName: 'Your name',
    waitingPlayers: 'Waiting for players…',
    players: 'Players',
    hostStarts: 'The host picks the mode and starts.',
    connecting: 'Connecting…',
    connectionLost: 'Connection lost',
    roomNotFound: 'Room not found',
    roomFull: 'Room is full',
    roomStarted: 'The match already started',
    eliminated: 'Eliminated',
    finished: 'Finished',
    install: 'Install app',
    spellCastOnYou: '{name} cast {spell} on you',
    youCast: 'You cast {spell}',
    spell_petrify: 'Petrify',
    spell_ivy: 'Ivy',
    spell_towerPiece: 'Tower Piece',
    spell_extraLife: 'Extra Life',
    spell_undo: 'Undo',
    spell_large: 'Large',
    spell_mystery: 'Mystery',
    spell_slowDown: 'Slow Down',
    spell_fastBrick: 'Fast Brick',
    spell_iceBrick: 'Ice Brick',
    spell_autoRotate: 'Auto Rotate',
    spell_noRotate: 'No Rotate',
    spell_bubble: 'Bubble',
    spell_ghosts: 'Ghosts',
    spell_mist: 'Mist',
    spell_grass: 'Grass',
    spell_super: 'Super',
    spell_superDuper: 'Super Duper',
  },
};

export const LANGS = Object.keys(DICT);
const STORAGE_KEY = 'tetris2.lang';

function detect() {
  const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
  if (saved && DICT[saved]) return saved;
  const nav = (globalThis.navigator?.language || 'es').slice(0, 2);
  return DICT[nav] ? nav : 'en';
}

let lang = detect();

export function getLang() {
  return lang;
}

export function setLang(next) {
  if (!DICT[next]) return;
  lang = next;
  globalThis.localStorage?.setItem(STORAGE_KEY, next);
  if (globalThis.document) {
    document.documentElement.lang = next;
    applyI18n(document);
  }
}

export function t(key, vars = {}) {
  const s = DICT[lang][key] ?? DICT.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

export function applyI18n(root) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
}

export const _dict = DICT; // exposed for tests
