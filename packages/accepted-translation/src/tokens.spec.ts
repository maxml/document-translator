import { describe, expect, it } from '@jest/globals';
import { acceptTranslation } from './accepted-translation';
import { NUMBER_CONVENTIONS, extractTokens, scanNumbers } from './tokens';
import { input, uk } from './test-support';

const accepted = (source: string, target: string, pair: [string, string] = ['en', 'uk']): boolean => acceptTranslation(input(source, target, pair)).ok;

describe('for English to Ukrainian 1,500 equals 1 500 and 1.5 equals 1,5, 1.5 against 1 500 is refused, and a lost 2013 in newstest2013 and a dropped clause with 10-minute are refused', () => {
  it('passes the five mismatches of the pdf-engine run that are only a convention', () => {
    expect(accepted('The model has 3.5 billion parameters.', uk('Model maye 3,5 mlrd parametriv.'))).toBe(true);
    expect(accepted('Scores of 4.5 points were reported.', uk('Povidomleno pro 4,5 baliv.'))).toBe(true);
    expect(accepted('A threshold of 0.3 was used.', uk('Vykorystano porih 0,3.'))).toBe(true);
    expect(accepted('The version 1.2 was released.', uk('Vypushcheno versiyu 1,2.'))).toBe(true);
    expect(accepted('It has 100,000 documents.', uk('Vono maye 100 000 dokumentiv.'))).toBe(true);
    expect(accepted('It has 100,000 documents.', uk('Vono maye 100 000 dokumentiv.'))).toBe(true);
  });

  it('refuses the two real losses of that run', () => {
    const dropped = acceptTranslation(input('The test set newstest2013 was used for scoring.', uk('Testovyj nabir ') + 'newstest' + uk(' vykorystano dlya otsinky.')));
    expect(dropped.ok).toBe(false);
    if (!dropped.ok) {
      expect(dropped.reason).toBe('identifiers_changed');
      expect(dropped.tokens.identifiers?.missing).toEqual(['newstest2013']);
    }
    const clause = acceptTranslation(input('Wait for the 10-minute interval, then restart the service.', uk('Potim perezapustit servis.')));
    expect(clause.ok).toBe(false);
    if (!clause.ok) expect(clause.tokens.numbers?.missing).toEqual(['10']);
  });

  it('pins the convention per side', () => {
    expect(accepted('Pay 1,500 dollars.', uk('Splatit 1 500 dolariv.'))).toBe(true);
    expect(accepted('Pay 1.5 dollars.', uk('Splatit 1 500 dolariv.'))).toBe(false);
    expect(accepted('Pay 1,500 dollars.', uk('Splatit 1,5 dolariv.'))).toBe(false);
  });

  it('accepts a number copied unchanged into the target and refuses a copied one that lost a digit', () => {
    expect(accepted('The value is 3.5 here.', uk('Znachennya tut 3.5.'))).toBe(true);
    expect(accepted('The value is 3.5 here.', uk('Znachennya tut 3.'))).toBe(false);
  });

  it('keeps the digits of a spurious word in a header and states it as a known limit', () => {
    // Known limit: `NIST AI 100-1` answered as `NIST AI 100- 1` keeps all its digits, so the check passes it.
    expect(accepted('NIST AI 100-1', 'NIST AI 100- 1')).toBe(true);
  });

  it('refuses a changed digit inside a version and a number cut out of an identifier', () => {
    expect(accepted('Install v3.5.5 now.', uk('Vstanovit') + ' v3.55.5 ' + uk('zaraz.'))).toBe(false);
    expect(accepted(uk('Znachennya tut 4687.'), 'The value here is 46687.', ['uk', 'en'])).toBe(false);
    expect(accepted(uk('Znachennya tut 4687.'), 'The value here is 4687.', ['uk', 'en'])).toBe(true);
  });
});

// One group per shipped pair and direction, the same three cases, each written in that pair's conventions.
const THOUSANDS: Record<string, string> = { en: '1,500', uk: '1 500', de: '1.500' };
const DECIMAL: Record<string, string> = { en: '1.5', uk: '1,5', de: '1,5' };
const SENTENCE: Record<string, (n: string) => string> = {
  en: (n) => `The price is ${n} euro.`,
  uk: (n) => uk('Tsina stanovyt ') + n + uk(' yevro.'),
  de: (n) => `Der Preis betraegt ${n} Euro.`,
};
const PAIRS: Array<[string, string]> = [
  ['en', 'uk'], ['uk', 'en'], ['en', 'de'], ['de', 'en'],
];

describe.each(PAIRS)('number conventions for %s to %s', (source, target) => {
  it('reads thousands and decimals by each side and compares by value', () => {
    expect(accepted(SENTENCE[source]!(THOUSANDS[source]!), SENTENCE[target]!(THOUSANDS[target]!), [source, target])).toBe(true);
    expect(accepted(SENTENCE[source]!(DECIMAL[source]!), SENTENCE[target]!(DECIMAL[target]!), [source, target])).toBe(true);
  });
  it('refuses a decimal source against a thousands target', () => {
    expect(accepted(SENTENCE[source]!(DECIMAL[source]!), SENTENCE[target]!(THOUSANDS[target]!), [source, target])).toBe(false);
  });
  it('refuses a thousands source against a decimal target', () => {
    expect(accepted(SENTENCE[source]!(THOUSANDS[source]!), SENTENCE[target]!(DECIMAL[target]!), [source, target])).toBe(false);
  });
});

describe('the convention table and the scanner', () => {
  it('holds the three shipped languages and reads no character both ways', () => {
    expect(Object.keys(NUMBER_CONVENTIONS).sort()).toEqual(['de', 'en', 'uk']);
    for (const convention of Object.values(NUMBER_CONVENTIONS)) expect(convention.thousands).not.toContain(convention.decimal);
  });

  it('reads a comma only as thousands in English and only as a decimal in Ukrainian', () => {
    expect(scanNumbers('1,5', NUMBER_CONVENTIONS.en).map((n) => n.value)).toEqual(['1', '5']);
    expect(scanNumbers('1,500', NUMBER_CONVENTIONS.en).map((n) => n.value)).toEqual(['1500']);
    expect(scanNumbers('1,5', NUMBER_CONVENTIONS.uk).map((n) => n.value)).toEqual(['1.5']);
    expect(scanNumbers('1,500', NUMBER_CONVENTIONS.uk).map((n) => n.value)).toEqual(['1.500']);
    expect(scanNumbers('2013 2014', NUMBER_CONVENTIONS.uk).map((n) => n.value)).toEqual(['2013', '2014']);
  });

  it('compares raw strings for a pair with a language the table does not hold', () => {
    expect(accepted('Pay 1,500 dollars.', uk('Splatit 1 500 dolariv.'), ['en', 'pl'])).toBe(false);
    expect(accepted('Pay 1,500 dollars.', uk('Splatit 1,500 dolariv.'), ['en', 'pl'])).toBe(true);
    expect(acceptTranslation({ ...input('Pay 1,500 dollars.', uk('Splatit 1 500 dolariv.')), sourceLanguage: undefined }).ok).toBe(false);
  });

  it('extracts the same classes from Latin and Cyrillic text', () => {
    const latin = extractTokens('Use `npm i` with v2.1.0 at https://example.org/a?b=1 for 512 MB and {name}.', NUMBER_CONVENTIONS.en);
    expect(latin.code).toEqual(['`npm i`']);
    expect(latin.identifiers).toEqual(['v2.1.0']);
    expect(latin.urls).toEqual(['https://example.org/a?b=1']);
    expect(latin.units).toEqual(['MB']);
    expect(latin.placeholders).toEqual(['{name}']);
    expect(latin.numbers.map((n) => n.value)).toEqual(['512']);
    const cyrillic = extractTokens(uk('Vykorystajte ') + '`npm i` ' + uk('z') + ' v2.1.0 https://example.org/a?b=1 ' + uk('dlya') + ' 512 MB {name}.', NUMBER_CONVENTIONS.uk);
    expect(cyrillic.code).toEqual(latin.code);
    expect(cyrillic.identifiers).toEqual(latin.identifiers);
    expect(cyrillic.urls).toEqual(latin.urls);
    expect(cyrillic.units).toEqual(latin.units);
    expect(cyrillic.placeholders).toEqual(latin.placeholders);
    expect(cyrillic.numbers.map((n) => n.value)).toEqual(['512']);
  });
});
