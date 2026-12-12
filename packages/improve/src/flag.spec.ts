import { flagReason, looksUntranslated } from './flag';

describe('what the deterministic checks flag', () => {
  it('flags a unit that failed the unit check, with the reason the check gave', () => {
    expect(flagReason({ sourceText: 'The price is 42 dollars.', candidate: 'Ціна 43 долари.', failure: 'number_mismatch' }))
      .toBe('check_failed:number_mismatch');
  });

  it('flags a sentence the engine handed back unchanged', () => {
    const text = 'This sentence stayed in English.';
    expect(looksUntranslated(text, `  ${text.toUpperCase()}  `)).toBe(true);
    expect(flagReason({ sourceText: text, candidate: text, failure: null })).toBe('untranslated');
  });

  it('leaves a short name or code alone, and a translated sentence alone', () => {
    expect(looksUntranslated('Acme Widget', 'Acme Widget')).toBe(false);
    expect(looksUntranslated('npm install', 'npm install')).toBe(false);
    expect(flagReason({ sourceText: 'Hello there my friend.', candidate: 'Привіт, мій друже.', failure: null })).toBeNull();
  });
});
