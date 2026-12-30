import { describe, it, expect, beforeEach } from 'vitest';
import { rivalTagInfo } from '../client/src/ui/rivalTag.js';
import { setLang } from '../client/src/i18n.js';

const rival = (over = {}) => ({ status: 'playing', snapshot: { height: 4.26 }, ...over });

describe('rivalTagInfo (S44, S45)', () => {
  beforeEach(() => setLang('en'));

  it('Puzzle: shows the live block score with the pieces label (S44)', () => {
    expect(rivalTagInfo(rival({ score: 7, finalScore: null }), 'puzzle')).toMatchObject({
      label: 'Pieces', value: '7', state: 'playing', stateText: '',
    });
  });

  it('Puzzle: the final score wins over the live score once finished (S44)', () => {
    expect(rivalTagInfo(rival({ status: 'finished', score: 9, finalScore: 6 }), 'puzzle')).toMatchObject({
      label: 'Pieces', value: '6', state: 'finished', stateText: 'Finished',
    });
  });

  it('Puzzle: a remote rival without score data shows 0', () => {
    expect(rivalTagInfo(rival(), 'puzzle')).toMatchObject({ label: 'Pieces', value: '0' });
  });

  it('other modes keep showing the height without label', () => {
    for (const mode of ['race', 'survival']) {
      expect(rivalTagInfo(rival({ score: 3 }), mode)).toMatchObject({ label: '', value: '4.3', state: 'playing' });
    }
    expect(rivalTagInfo({ status: 'playing' }, 'race').value).toBe('0.0');
  });

  it('flags eliminated rivals (S45)', () => {
    expect(rivalTagInfo(rival({ status: 'out' }), 'survival')).toMatchObject({ state: 'out', stateText: 'Eliminated' });
  });

  it('uses the selected language', () => {
    setLang('es');
    expect(rivalTagInfo(rival({ status: 'finished', finalScore: 2 }), 'puzzle')).toMatchObject({
      label: 'Piezas', value: '2', stateText: 'Llegó',
    });
    setLang('en');
  });
});

describe('rivalTagInfo classic (S47)', () => {
  it('shows the rival points (final once done) with the points label', () => {
    setLang('en');
    expect(rivalTagInfo(rival({ score: 1240, finalScore: null }), 'classic')).toMatchObject({
      label: 'Points', value: '1240', state: 'playing',
    });
    expect(rivalTagInfo(rival({ status: 'out', score: 300, finalScore: 280 }), 'classic')).toMatchObject({
      label: 'Points', value: '280', state: 'out',
    });
    expect(rivalTagInfo(rival(), 'classic').value).toBe('0');
    setLang('es');
    expect(rivalTagInfo(rival({ score: 40 }), 'classic')).toMatchObject({ label: 'Puntos', value: '40' });
    setLang('en');
  });
});

describe('classic end condition text (S47.3)', () => {
  it('describes "until the limit" and the timed durations', async () => {
    const { endConditionText } = await import('../client/src/ui/endChoice.js');
    setLang('es');
    expect(endConditionText(null)).toBe('Hasta el límite');
    expect(endConditionText(180)).toBe('Por tiempo — 3 min');
    setLang('en');
    expect(endConditionText(120)).toBe('By time — 2 min');
  });
});

describe('game layout (S48, S49, S51)', () => {
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const outer = (L) => ({ left: L.x - L.frame, top: L.y - L.frame, right: L.x + L.w + L.frame, bottom: L.y + L.h + L.frame });

  it('a match without rivals is a solo (full-width) layout; with rivals it is not (S48, S21)', async () => {
    const { isSoloLayout } = await import('../client/src/ui/layout.js');
    const me = { id: 'me' };
    expect(isSoloLayout([me], me)).toBe(true);
    expect(isSoloLayout([me, { id: 'bot1' }], me)).toBe(false);
    expect(isSoloLayout([], null)).toBe(true);
  });

  it('magic cards stay at the top of the well on desktop and touch screens (L66, S52)', async () => {
    const { magicSlot } = await import('../client/src/ui/layout.js');
    expect(magicSlot({ touch: true })).toBe('well');
    expect(magicSlot({ touch: false })).toBe('well');
  });

  it('classic well fills the height on mobile below a compact HUD, clear of HUD and next piece (S49)', async () => {
    const { classicWellLayout } = await import('../client/src/render/classicLayout.js');
    const hud = { left: 0, top: 0, right: 250, bottom: 70 };
    const next = { left: 310, top: 8, right: 366, bottom: 64 };
    const L = classicWellLayout({ width: 374, height: 740, obstacles: [hud, next] });
    expect(L.w).toBe(10 * L.cell);
    expect(L.h).toBe(20 * L.cell);
    expect(L.cell).toBeGreaterThanOrEqual(30); // was 23 px with the 200 px HUD reserve
    for (const o of [hud, next]) expect(overlaps(outer(L), o)).toBe(false);
    expect(outer(L).left).toBeGreaterThanOrEqual(0);
    expect(outer(L).right).toBeLessThanOrEqual(374);
    expect(outer(L).bottom).toBeLessThanOrEqual(740);
  });

  it('classic well on desktop sits between the HUD column and the next piece at full height (S49)', async () => {
    const { classicWellLayout } = await import('../client/src/render/classicLayout.js');
    const hud = { left: 0, top: 0, right: 160, bottom: 230 };
    const next = { left: 583, top: 8, right: 695, bottom: 120 };
    const L = classicWellLayout({ width: 703, height: 776, obstacles: [hud, next] });
    expect(L.cell).toBeGreaterThanOrEqual(35);
    for (const o of [hud, next]) expect(overlaps(outer(L), o)).toBe(false);
    expect(outer(L).top).toBeGreaterThanOrEqual(0);
    expect(outer(L).bottom).toBeLessThanOrEqual(776);
  });

  it('classic well on mobile also keeps clear of the tiny rivals column at the right (S49, S10)', async () => {
    const { classicWellLayout } = await import('../client/src/render/classicLayout.js');
    const hud = { left: 0, top: 0, right: 302, bottom: 92 };
    const next = { left: 312, top: 6, right: 368, bottom: 62 };
    const rivals = { left: 322, top: 126, right: 368, bottom: 344 };
    const L = classicWellLayout({ width: 374, height: 748, obstacles: [hud, next, rivals] });
    for (const o of [hud, next, rivals]) expect(overlaps(outer(L), o)).toBe(false);
    expect(L.cell).toBeGreaterThanOrEqual(28);
  });

  it('without obstacles the well is centred and as big as fits', async () => {
    const { classicWellLayout } = await import('../client/src/render/classicLayout.js');
    const L = classicWellLayout({ width: 1256, height: 776, margin: 4 });
    expect(L.cell).toBe(Math.floor((776 - 8) / 21));
    expect(L.x + L.w / 2).toBeCloseTo(628, 0);
  });
});

describe('classic ghost piece is all white (S62)', () => {
  // Records what _ghost draws on a fake 2D context.
  const fakeCtx = () => {
    const ops = [];
    const ctx = {
      globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
      save() {}, restore() {},
      fillRect(x, y, w, h) { ops.push({ op: 'fill', style: ctx.fillStyle, alpha: ctx.globalAlpha, x, y, w, h }); },
      strokeRect(x, y, w, h) { ops.push({ op: 'stroke', style: ctx.strokeStyle, alpha: ctx.globalAlpha, x, y, w, h }); },
      drawImage() { ops.push({ op: 'image' }); },
    };
    return { ctx, ops };
  };
  const geom = { x0: 10, c: 30, cols: 10, rows: 20, rowY: (row) => (19 - row) * 30 };

  it('fills every ghost cell with translucent white and outlines it in the same white, for any piece kind (S62, L76)', async () => {
    const { BoardView } = await import('../client/src/render/renderer.js');
    for (const kind of ['I', 'O', 'T', 'S', 'Z', 'J', 'L']) {
      const { ctx, ops } = fakeCtx();
      const cells = [[3, 0], [4, 0], [5, 0], [6, 0]];
      BoardView.prototype._ghost.call({ ctx }, { kind, cells }, geom);
      expect(ops.some((o) => o.op === 'image')).toBe(false); // no coloured piece tile
      const fills = ops.filter((o) => o.op === 'fill');
      const strokes = ops.filter((o) => o.op === 'stroke');
      expect(fills).toHaveLength(4);
      expect(strokes).toHaveLength(4); // border in the same colour as the fill (L76)
      for (const o of [...fills, ...strokes]) expect(o.style.toLowerCase()).toBe('#fcfcfc');
      for (const o of strokes) expect(o.alpha).toBe(fills[0].alpha);
      // Moderate fill alpha: the ghost stays distinguishable from landed pieces.
      for (const o of fills) { expect(o.alpha).toBeGreaterThanOrEqual(0.2); expect(o.alpha).toBeLessThanOrEqual(0.6); }
      // Cells land where the grid says (column 3, bottom row).
      expect(fills[0]).toMatchObject({ x: 10 + 3 * 30, y: 19 * 30, w: 30, h: 30 });
    }
  });

  it('skips cells outside the well', async () => {
    const { BoardView } = await import('../client/src/render/renderer.js');
    const { ctx, ops } = fakeCtx();
    BoardView.prototype._ghost.call({ ctx }, { kind: 'T', cells: [[-1, 0], [10, 0], [2, 20], [2, 3]] }, geom);
    expect(ops.filter((o) => o.op === 'fill')).toHaveLength(1);
  });
});

describe('rivalTagInfo survival lives (S54)', () => {
  it('Survival: the tile carries the rival lives out of the max (hearts)', () => {
    setLang('en');
    expect(rivalTagInfo(rival({ lives: 2, maxLives: 3 }), 'survival')).toMatchObject({
      label: '', value: '4.3', lives: { current: 2, max: 3 },
    });
    expect(rivalTagInfo(rival({ status: 'out', lives: 0, maxLives: 3 }), 'survival')).toMatchObject({
      state: 'out', lives: { current: 0, max: 3 },
    });
  });

  it('Survival: a remote rival whose lives arrived without maxLives keeps a max of at least its lives', () => {
    expect(rivalTagInfo(rival({ lives: 3 }), 'survival').lives).toEqual({ current: 3, max: 3 });
  });

  it('no lives on the tile outside Survival or without lives data', () => {
    for (const mode of ['race', 'puzzle', 'classic']) {
      expect(rivalTagInfo(rival({ lives: null, maxLives: null }), mode).lives).toBeNull();
    }
    expect(rivalTagInfo(rival(), 'survival').lives).toBeNull();
  });
});

describe('classic well bottom space (L76)', () => {
  it('leaves at least the requested gap between the well frame and the bottom edge', async () => {
    const { classicWellLayout } = await import('../client/src/render/classicLayout.js');
    for (const [width, height] of [[1256, 776], [374, 748], [546, 497]]) {
      const L = classicWellLayout({ width, height, bottomGap: 16 });
      expect(L.y + L.h + L.frame).toBeLessThanOrEqual(height - 16);
    }
  });
});

// Performance: rival boards are small, so they are drawn at 30 fps (every
// other 60 fps frame), staggered so each frame draws about half of them.
describe('rival render throttle', () => {
  it('draws each rival every other frame, staggered by index, with the skipped time', async () => {
    const { rivalRenderDt } = await import('../client/src/ui/layout.js');
    const dt = 1 / 60;
    const a = {};
    const b = {};
    const drawn = [];
    for (let frame = 1; frame <= 4; frame++) {
      drawn.push([rivalRenderDt(a, frame, 0, dt), rivalRenderDt(b, frame, 1, dt)]);
    }
    // Frame 1 draws both (first draw), then rival 0 on even frames, rival 1 on odd.
    expect(drawn).toEqual([
      [dt, dt],
      [dt, null],
      [null, 2 * dt],
      [2 * dt, null],
    ]);
  });

  it('draws on the first call so a new rival view is never left blank', async () => {
    const { rivalRenderDt } = await import('../client/src/ui/layout.js');
    expect(rivalRenderDt({}, 1, 0, 0.01)).toBe(0.01);
  });
});

describe('zoomedRivalAfterTap (mobile rival zoom)', () => {
  it('opens a tapped rival big, closes it on a second tap, switches to another', async () => {
    const { zoomedRivalAfterTap } = await import('../client/src/ui/layout.js');
    expect(zoomedRivalAfterTap(null, 'b')).toBe('b');
    expect(zoomedRivalAfterTap('b', 'b')).toBe(null);
    expect(zoomedRivalAfterTap('b', 'c')).toBe('c');
  });
});
