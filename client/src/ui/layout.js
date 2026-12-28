// Game screen layout decisions (pure, testable without a DOM).

// Solo match (S48): no rivals on screen, so the player's well takes the whole
// arena instead of the 56 % share it keeps next to rivals (S21).
export function isSoloLayout(players, local) {
  return !(players || []).some((p) => p && p !== local);
}

// Where the magic offer cards live: touch screens put them at the right end of
// the button bar, stacked vertically (bottom-right, S46, S51); desktop keeps the
// original placement at the top of the well (S26, L66).
export function magicSlot({ touch }) {
  return touch ? 'bar' : 'well';
}
