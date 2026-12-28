// Game screen layout decisions (pure, testable without a DOM).

// Solo match (S48): no rivals on screen, so the player's well takes the whole
// arena instead of the 56 % share it keeps next to rivals (S21).
export function isSoloLayout(players, local) {
  return !(players || []).some((p) => p && p !== local);
}

// Where the magic offer cards live so they never cover the play area (S51):
// touch screens put them at the right end of the button bar, stacked vertically
// (bottom-right, S46); otherwise they sit in the HUD column under the stats.
export function magicSlot({ touch }) {
  return touch ? 'bar' : 'hud';
}
