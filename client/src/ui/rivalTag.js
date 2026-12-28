// Pure data for a rival tile's tag (no DOM): what number it shows and whether
// that rival is still playing, finished or out (S44, S45), plus its lives in
// Survival (S54, `lives` null elsewhere).
import { t } from '../i18n.js';

const STATE_TEXT = { finished: 'finished', out: 'eliminated' };

export function rivalTagInfo(player, mode) {
  const state = player?.status === 'finished' || player?.status === 'out' ? player.status : 'playing';
  const stateText = STATE_TEXT[state] ? t(STATE_TEXT[state]) : '';
  if (mode === 'puzzle') {
    // Puzzle: the rival's block score; final once finished (L57 contract).
    return { label: t('pieces'), value: String(player?.finalScore ?? player?.score ?? 0), state, stateText, lives: null };
  }
  if (mode === 'classic') {
    // Classic: the rival's NES points, final once topped out or out of time (S47.4).
    return { label: t('points'), value: String(player?.finalScore ?? player?.score ?? 0), state, stateText, lives: null };
  }
  // Survival: lives (remote ones arrive through setRemoteState) as hearts (S54).
  const n = Number(player?.lives);
  const lives = mode === 'survival' && player?.lives != null && Number.isFinite(n)
    ? { current: Math.max(0, n), max: Math.max(Number(player.maxLives) || 0, n) }
    : null;
  return { label: '', value: (player?.snapshot?.height ?? 0).toFixed(1), state, stateText, lives };
}
