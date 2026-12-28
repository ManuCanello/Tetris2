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
