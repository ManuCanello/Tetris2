// Game screen layout decisions (pure, testable without a DOM).

// Solo match (S48): no rivals on screen, so the player's well takes the whole
// arena instead of the 56 % share it keeps next to rivals (S21).
export function isSoloLayout(players, local) {
  return !(players || []).some((p) => p && p !== local);
}

// Where the magic offer cards live: at the top of the well everywhere (S26,
// L66); touch screens stack the cards vertically there via CSS (S52, which
// supersedes the S46 button-bar placement).
export function magicSlot() {
  return 'well';
}
