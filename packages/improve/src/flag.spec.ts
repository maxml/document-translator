import { flagReason, looksUntranslated } from './flag';

// Target-language samples are built from code points: product files hold Latin-script text only.
const fromCodes = (codes: number[]): string => String.fromCodePoint(...codes);
const TRANSLATED_PRICE = fromCodes([0x426, 0x456, 0x43d, 0x430]) + ' 43 ' + fromCodes([0x434, 0x43e, 0x43b, 0x430, 0x440, 0x438]) + '.';
const TRANSLATED_HELLO = fromCodes([0x41f, 0x440, 0x438, 0x432, 0x456, 0x442]) + ', ' + fromCodes([0x43c, 0x456, 0x439]) + ' ' + fromCodes([0x434, 0x440, 0x443, 0x436, 0x435]) + '.';

describe('what the deterministic checks flag', () => {
  it('flags a unit that failed the unit check, with the reason the check gave', () => {
    expect(flagReason({ sourceText: 'The price is 42 dollars.', candidate: TRANSLATED_PRICE, failure: 'number_mismatch' }))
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
    expect(flagReason({ sourceText: 'Hello there my friend.', candidate: TRANSLATED_HELLO, failure: null })).toBeNull();
  });
});
