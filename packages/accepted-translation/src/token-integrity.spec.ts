import { describe, expect, it } from '@jest/globals';
import { acceptTranslation } from './accepted-translation';
import { input, uk } from './test-support';

const ok = (source: string, target: string, pair: [string, string] = ['en', 'uk']): boolean => acceptTranslation(input(source, target, pair)).ok;
const MINUS = String.fromCodePoint(0x2212);
const EN_DASH = String.fromCodePoint(0x2013);

describe('a target number satisfies at most one source number', () => {
  it('refuses a dropped 3 hidden behind a kept 3.5, in both orders', () => {
    expect(ok('Values: 3.5 and 3.', uk('Znachennya: 3.5.'))).toBe(false);
    expect(ok('Values: 3 and 3.5.', uk('Znachennya: 3.5.'))).toBe(false);
    expect(ok('Values: 3.5 and 3.', uk('Znachennya: 3.5 i 3.'))).toBe(true);
    expect(ok('Values: 3 and 3.5.', uk('Znachennya: 3 i 3.5.'))).toBe(true);
    expect(ok('Values: 3 and 3.5.', uk('Znachennya: 3.5 i 3.'))).toBe(true);
  });

  it('refuses repeated and mixed localized and copied decimals that would reuse a target token', () => {
    expect(ok('A 3.5, 3.5 and 3.', uk('Test 3.5, 3,5 i 3.'))).toBe(true);
    expect(ok('A 3.5, 3.5 and 3.', uk('Test 3.5, 3,5.'))).toBe(false);
    expect(ok('A 3.5, 3.5 and 3.', uk('Test 3,5, 3,5.'))).toBe(false);
    expect(ok('A 3.5 and 3.5.', uk('Test 3.5.'))).toBe(false);
    expect(ok('A 3.5 and 3.5.', uk('Test 3.5 i 3,5.'))).toBe(true);
    expect(ok('A 1.5 and 1 and 5.', uk('Test 1,5 i 1.'))).toBe(false);
    expect(ok('A 1.5 and 1 and 5.', uk('Test 1,5 i 1 i 5.'))).toBe(true);
  });
});

describe('a numeric sign is part of the number', () => {
  it('refuses a lost, added or flipped sign, ASCII and Unicode minus', () => {
    expect(ok('Temperature: -10 °C.', uk('Temperatura: 10 °C.'))).toBe(false);
    expect(ok('Temperature: ' + MINUS + '10 °C.', uk('Temperatura: 10 °C.'))).toBe(false);
    expect(ok('Temperature: 10 °C.', uk('Temperatura: -10 °C.'))).toBe(false);
    expect(ok('Temperature: 10 °C.', uk('Temperatura: ' + MINUS + '10 °C.'))).toBe(false);
  });

  it('refuses the DT-024 review input: -42 answered as 42, in every sign direction', () => {
    expect(ok('The value is -42.', uk('Znachennya tut 42.'))).toBe(false);
    expect(ok('The value is 42.', uk('Znachennya tut -42.'))).toBe(false);
    expect(ok('The value is ' + MINUS + '42.', uk('Znachennya tut 42.'))).toBe(false);
    expect(ok('The value is -42.', uk('Znachennya tut ' + MINUS + '42.'))).toBe(true);
    expect(ok('The value is ' + MINUS + '42.', uk('Znachennya tut -42.'))).toBe(true);
    expect(ok('The value is -42.', uk('Znachennya tut -42.'))).toBe(true);
  });

  it('accepts a kept sign, in either minus character', () => {
    expect(ok('Temperature: -10 °C.', uk('Temperatura: -10 °C.'))).toBe(true);
    expect(ok('Temperature: -10 °C.', uk('Temperatura: ' + MINUS + '10 °C.'))).toBe(true);
    expect(ok('Temperature: ' + MINUS + '2,5 °C.', uk('Temperatura: -2,5 °C.'), ['uk', 'uk'])).toBe(true);
  });

  it('does not read range punctuation or a hyphen as a sign', () => {
    expect(ok('Range 10-20 items, ISO-9001 and a 10-minute wait.', uk('Diapazon 10-20 elementiv, ISO-9001 ta 10-khvylynne ochikuvannya.'))).toBe(true);
    expect(ok('Range 10-20 items.', uk('Diapazon 10') + EN_DASH + '20 ' + uk('elementiv.'))).toBe(true);
    expect(ok('Range 10 - 20 items.', uk('Diapazon 10 - 20 elementiv.'))).toBe(true);
  });
});

describe('a unit symbol that is not in the plain list is still a unit', () => {
  it('refuses a kPa that became Pa or was dropped, and accepts it kept', () => {
    // Unit symbols are Latin letters: they are appended after uk(), which would turn lower-case Latin into Cyrillic.
    expect(ok('Use 10 kPa.', uk('Vizmit ') + '10 kPa.')).toBe(true);
    expect(ok('Use 10 kPa.', uk('Vizmit ') + '10 Pa.')).toBe(false);
    expect(ok('Use 10 kPa.', uk('Vizmit ') + '10.')).toBe(false);
    expect(ok('Use 10 Pa.', uk('Vizmit ') + '10 kPa.')).toBe(false);
  });

  it.each([['MPa', 'kPa'], ['hPa', 'Pa'], ['GPa', 'MPa'], ['bar', 'mbar'], ['kV', 'V'], ['kN', 'N'], ['MW', 'kW'], ['kWh', 'Wh'], ['mL', 'L'], ['kJ', 'J']])('refuses %s answered as %s', (a, b) => {
    expect(ok(`Rated at 5 ${a} here.`, `${uk('Nominalne ')}5 ${a} ${uk('tut.')}`)).toBe(true);
    expect(ok(`Rated at 5 ${a} here.`, `${uk('Nominalne ')}5 ${b} ${uk('tut.')}`)).toBe(false);
  });
});

describe('a URL keeps the closing characters that belong to it', () => {
  it('refuses a URL that lost its closing parenthesis', () => {
    expect(ok('See https://example.org/a_(b) now.', uk('Dyvitsya ') + 'https://example.org/a_(b) ' + uk('zaraz.'))).toBe(true);
    expect(ok('See https://example.org/a_(b) now.', uk('Dyvitsya ') + 'https://example.org/a_(b ' + uk('zaraz.'))).toBe(false);
    expect(ok('See https://example.org/a_(b) now.', uk('Dyvitsya ') + 'https://example.org/a_b ' + uk('zaraz.'))).toBe(false);
  });

  it('keeps sentence punctuation and an enclosing parenthesis outside the URL', () => {
    expect(ok('See https://example.org/a, then (https://example.org/b) and https://example.org/c.', uk('Dyvitsya ') + 'https://example.org/a, ' + uk('potim (') + 'https://example.org/b) ' + uk('ta ') + 'https://example.org/c.')).toBe(true);
    expect(ok('See (https://example.org/b) now.', uk('Dyvitsya ') + 'https://example.org/b ' + uk('zaraz.'))).toBe(true);
  });
});

describe('equal numeric values compare equal whatever the separator and trailing fractional zeros', () => {
  it('accepts 1.50 as 1,5 and 3 as 3.0, and refuses a different decimal', () => {
    expect(ok('Price: 1.50 euro.', uk('Tsina: 1,5 yevro.'))).toBe(true);
    expect(ok('Price: 1.5 euro.', uk('Tsina: 1,50 yevro.'))).toBe(true);
    expect(ok('Count: 3.0 items.', uk('Kilkist: 3 elementy.'))).toBe(true);
    expect(ok('Count: 3 items.', uk('Kilkist: 3,0 elementy.'))).toBe(true);
    expect(ok('Price: 1.50 euro.', uk('Tsina: 1,51 yevro.'))).toBe(false);
    expect(ok('Price: 1.05 euro.', uk('Tsina: 1,5 yevro.'))).toBe(false);
    expect(ok('Price: 10.0 euro.', uk('Tsina: 1,0 yevro.'))).toBe(false);
  });

  it('keeps exact decimal precision, with no floating point collision', () => {
    expect(ok('Value 0.30000000000000004 here.', uk('Znachennya 0,3 tut.'))).toBe(false);
    expect(ok('Value 9007199254740993 here.', uk('Znachennya 9007199254740992 tut.'))).toBe(false);
  });
});

describe('every rejection carries the actual per-class differences, empty answers included', () => {
  it('reports the missing number and unit of an empty answer, with empty_output as the primary reason', () => {
    for (const text of ['', '  \n ']) {
      const result = acceptTranslation(input('Use 512 MB.', text));
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.reason).toBe('empty_output');
      expect(result.tokens.numbers).toEqual({ missing: ['512'], added: [] });
      expect(result.tokens.units).toEqual({ missing: ['MB'], added: [] });
    }
  });

  it('reports a lost protected span and URL of an empty answer', () => {
    const source = 'Open https://example.org/a now.';
    const result = acceptTranslation(input(source, '', ['en', 'uk'], [{ start: 0, end: 4 }]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.tokens.urls).toEqual({ missing: ['https://example.org/a'], added: [] });
    expect(result.tokens.protected_spans).toEqual({ missing: ['Open'], added: [] });
  });
});
