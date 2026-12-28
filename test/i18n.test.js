import { describe, it, expect } from 'vitest';
import { _dict, t, setLang, LANGS } from '../client/src/i18n.js';

describe('i18n', () => {
  it('offers Spanish and English with the same keys', () => {
    expect(LANGS.sort()).toEqual(['en', 'es']);
    expect(Object.keys(_dict.es).sort()).toEqual(Object.keys(_dict.en).sort());
  });

  it('translates and interpolates in the selected language', () => {
    setLang('es');
    expect(t('play')).toBe('Jugar');
    expect(t('winnerIs', { name: 'Ana' })).toBe('Ganó Ana');
    setLang('en');
    expect(t('play')).toBe('Play');
    expect(t('bot', { n: 2 })).toBe('Bot 2');
  });
});

describe('classic mode texts (S47)', () => {
  it('has the classic mode, HUD and end-condition keys in both languages', () => {
    const keys = ['modeClassic', 'modeClassicDesc', 'points', 'lines', 'level', 'toppedOut', 'timeUp',
      'endCondition', 'untilLimit', 'byTime', 'minutes', 'timeLeft'];
    for (const lang of ['es', 'en']) for (const k of keys) expect(_dict[lang][k], `${lang}.${k}`).toBeTruthy();
    setLang('es');
    expect(t('untilLimit')).toBe('Hasta el límite');
    expect(t('byTime')).toBe('Por tiempo');
    expect(t('minutes', { n: 3 })).toBe('3 min');
    setLang('en');
    expect(t('points')).toBe('Points');
  });
});
