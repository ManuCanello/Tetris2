// Game screen layout decisions (pure, testable without a DOM).

// Solo match (S48): no rivals on screen, so the player's well takes the whole
// arena instead of the 56 % share it keeps next to rivals (S21).
export function isSoloLayout(players, local) {
  return !(players || []).some((p) => p && p !== local);
}

// Rival boards are small, so they are drawn at 30 fps: every other frame,
// staggered by rival index so each frame draws about half of them. `view`
// keeps the time of the skipped frames, so animations keep their speed.
// Returns the dt to render with, or null to skip this frame.
export function rivalRenderDt(view, frameNo, index, dt) {
  view.pendingDt = (view.pendingDt || 0) + dt;
  if (view.drawn && (frameNo + index) % 2 !== 0) return null;
  const out = view.pendingDt;
  view.pendingDt = 0;
  view.drawn = true;
  return out;
}

// Where the magic offer cards live: at the top of the well everywhere (S26,
// L66); touch screens stack the cards vertically there via CSS (S52, which
// supersedes the S46 button-bar placement).
export function magicSlot() {
  return 'well';
}

// Mobile rival zoom: tapping a rival tile opens it big over the well; tapping
// the open one closes it, tapping another switches to it. Returns the rival id
// to show big, or null for none.
export function zoomedRivalAfterTap(current, tapped) {
  return current === tapped ? null : tapped;
}
