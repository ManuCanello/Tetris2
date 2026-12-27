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
