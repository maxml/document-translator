import { describe, expect, it } from '@jest/globals';
import { acceptTranslation } from './accepted-translation';
import { input, uk } from './test-support';

/**
 * Property-style specs for the token classes of numbers, signs and units. Each describe block generates its inputs
 * from fixtures written here, not from the production tables, so a form the extractor forgot cannot hide behind
 * its own constants.
 */
const ok = (source: string, target: string, pair: [string, string] = ['en', 'uk']): boolean => acceptTranslation(input(source, target, pair)).ok;

const MINUS = String.fromCodePoint(0x2212);
const NBSP = String.fromCodePoint(0xa0);
const THIN = String.fromCodePoint(0x2009);
const NARROW_NBSP = String.fromCodePoint(0x202f);

describe('a sign is part of the number across every sign form, spacing and context', () => {
  const SIGNS = ['-', MINUS];
  const SPACINGS = ['', ' ', NBSP, THIN];
  const contextsOf = (sign: string): string[] => (sign === MINUS ? [' ', '(', 'x'] : [' ', '(']);

  for (const sign of SIGNS) {
    for (const spacing of SPACINGS) {
      for (const context of contextsOf(sign)) {
        const label = `sign U+${sign.codePointAt(0)!.toString(16)} spacing U+${(spacing.codePointAt(0) ?? 0).toString(16)} after ${JSON.stringify(context)}`;
        const source = `Value${context}${sign}${spacing}10 here.`;
        const word = (tail: string): string => `${uk('Znachennya')}${context}${tail}${uk(' tut.')}`;

        it(`${label}: refuses a dropped sign, a plus and a lost number`, () => {
          expect(ok(source, word('10'))).toBe(false);
          expect(ok(source, word(`+${spacing}10`))).toBe(false);
          expect(ok(source, word(`+10`))).toBe(false);
          expect(ok(source, word(''))).toBe(false);
        });

        it(`${label}: refuses a sign added to an unsigned number`, () => {
          expect(ok(`Value${context}10 here.`, word(`${sign}${spacing}10`))).toBe(false);
          expect(ok(`Value${context}+10 here.`, word(`${sign}${spacing}10`))).toBe(false);
        });

        it(`${label}: accepts the sign kept, in either minus character and any spacing`, () => {
          expect(ok(source, word(`${sign}${spacing}10`))).toBe(true);
          // A hyphen after a letter is not a sign, so only U+2212 stands for the sign there.
          for (const otherSign of context === 'x' ? [MINUS] : SIGNS) for (const otherSpacing of SPACINGS) expect(ok(source, word(`${otherSign}${otherSpacing}10`))).toBe(true);
        });
      }
    }
  }

  it('reads U+2212 after a letter as a sign and a hyphen after a letter as a hyphen', () => {
    expect(ok(`Value x${MINUS}10.`, `${uk('Znachennya')} x+10.`)).toBe(false);
    expect(ok(`Value x${MINUS}10.`, `${uk('Znachennya')} x10.`)).toBe(false);
    expect(ok(`Value x${MINUS}10.`, `${uk('Znachennya')} x${MINUS}10.`)).toBe(true);
    expect(ok('Value x-10 and 10-20.', `${uk('Znachennya')} x-10 ${uk('i')} 10-20.`)).toBe(true);
    expect(ok('Range 10-20 items.', `${uk('Diapazon')} 10-20 ${uk('elementiv.')}`)).toBe(true);
  });
});

describe('a unit symbol survives whatever whitespace separates it from the number', () => {
  // An independent fixture of symbols, deliberately not read from the production table.
  const SYMBOLS = ['psi', 'atm', 'Torr', 'mmHg', 'inHg', 'bar', 'mbar', 'Pa', 'kPa', 'hPa', 'MPa', 'GPa', `${String.fromCodePoint(0xb0)}C`, `${String.fromCodePoint(0xb0)}F`, `${String.fromCodePoint(0xb0)}K`, 'kg', 'MB', 'ms', 'kV', 'mL'];
  const SEPARATORS = ['', ' ', '  ', NBSP, THIN, NARROW_NBSP, ` ${NBSP} `, `${THIN}${THIN}`];

  SYMBOLS.forEach((symbol, index) => {
    const other = SYMBOLS[(index + 1) % SYMBOLS.length]!;
    for (const separator of SEPARATORS) {
      const label = `10${JSON.stringify(separator)}${symbol}`;
      const source = `Use 10${separator}${symbol} now.`;
      const target = (tail: string): string => `${uk('Vizmit ')}10${tail} ${uk('zaraz.')}`;
      it(`${label}: accepts the kept symbol, refuses a changed or a dropped one`, () => {
        expect(ok(source, target(`${separator}${symbol}`))).toBe(true);
        expect(ok(source, target(`${NBSP}${symbol}`))).toBe(true);
        expect(ok(source, target(`${separator}${other}`))).toBe(false);
        expect(ok(source, target(''))).toBe(false);
      });
    }
  });

  it('refuses a unit that appears where the source had none, after any whitespace', () => {
    for (const separator of SEPARATORS) expect(ok('Use 10 now.', `${uk('Vizmit ')}10${separator}psi ${uk('zaraz.')}`)).toBe(false);
  });
});

describe('numeric values compare equal across leading and trailing zeros, with no floating point', () => {
  const LEADING = ['', '0', '00'];
  const WHOLES = ['1', '12', '123', '0'];
  const FRACTIONS = ['', '5', '25', '05'];
  const TRAILING = ['', '0', '00'];

  for (const whole of WHOLES) {
    for (const fraction of FRACTIONS) {
      for (const lead of LEADING) {
        for (const trail of TRAILING) {
          const sourceNumber = `${lead}${whole}${fraction === '' && trail === '' ? '' : `.${fraction}${trail}`}`;
          const canonical = fraction === '' ? whole : `${whole},${fraction}`;
          const targetVariants = [canonical, `0${canonical}`, fraction === '' ? `${canonical},0` : `${canonical}0`];
          it(`en ${sourceNumber} equals uk ${targetVariants.join(' / ')}`, () => {
            for (const variant of targetVariants) {
              expect(ok(`Price: ${sourceNumber} euro.`, `${uk('Tsina: ')}${variant} ${uk('yevro.')}`)).toBe(true);
              expect(ok(`Price: ${variant.replace(',', '.')} euro.`, `${uk('Tsina: ')}${sourceNumber.replace('.', ',')} ${uk('yevro.')}`)).toBe(true);
            }
          });
        }
      }
    }
  }

  it('still tells different values apart', () => {
    expect(ok('Price: 01.50 euro.', `${uk('Tsina: ')}1,5 ${uk('yevro.')}`)).toBe(true);
    expect(ok('Price: 01.50 euro.', `${uk('Tsina: ')}1,05 ${uk('yevro.')}`)).toBe(false);
    expect(ok('Price: 01.50 euro.', `${uk('Tsina: ')}10,5 ${uk('yevro.')}`)).toBe(false);
    expect(ok('Price: 10 euro.', `${uk('Tsina: ')}1 ${uk('yevro.')}`)).toBe(false);
    expect(ok('Price: 0.5 euro.', `${uk('Tsina: ')}5 ${uk('yevro.')}`)).toBe(false);
    expect(ok('Price: 100 euro.', `${uk('Tsina: ')}1 ${uk('yevro.')}`)).toBe(false);
    expect(ok('Price: 007 euro.', `${uk('Tsina: ')}7 ${uk('yevro.')}`)).toBe(true);
    expect(ok('Price: 007 euro.', `${uk('Tsina: ')}70 ${uk('yevro.')}`)).toBe(false);
  });
});

describe('a faithful multiset of numbers is accepted whenever a disjoint assignment exists', () => {
  it('accepts the review input en to de, in every source and target order', () => {
    const sources = ['Values: 1,234 and 1.234.', 'Values: 1.234 and 1,234.'];
    const targets = ['Werte: 1,234 und 1234.', 'Werte: 1234 und 1,234.'];
    for (const source of sources) for (const target of targets) expect(ok(source, target, ['en', 'de'])).toBe(true);
  });

  it('accepts the reverse direction de to en, in every order', () => {
    const sources = ['Werte: 1,234 und 1.234.', 'Werte: 1.234 und 1,234.'];
    const targets = ['Values: 1.234 and 1234.', 'Values: 1234 and 1.234.'];
    for (const source of sources) for (const target of targets) expect(ok(source, target, ['de', 'en'])).toBe(true);
  });

  it('still refuses a dropped number, a changed number and a reused token', () => {
    expect(ok('Values: 1,234 and 1.234.', 'Werte: 1,234.', ['en', 'de'])).toBe(false);
    expect(ok('Values: 1,234 and 1.234.', 'Werte: 1234 und 1234.', ['en', 'de'])).toBe(false);
    expect(ok('Values: 1,234 and 1.234.', 'Werte: 1,234 und 1,235.', ['en', 'de'])).toBe(false);
    expect(ok('Values: 1,234 and 1.234.', 'Werte: 1,234 und 1235.', ['en', 'de'])).toBe(false);
    expect(ok('Values: 1,234 and 1.234 and 5.', 'Werte: 1,234 und 1234.', ['en', 'de'])).toBe(false);
    expect(ok('Werte: 1,234 und 1.234.', 'Values: 1.234.', ['de', 'en'])).toBe(false);
    expect(ok('Values: 3.5 and 3.', `${uk('Znachennya: ')}3.5.`)).toBe(false);
  });
});

describe('a URL inside explicit delimiters keeps every character it holds', () => {
  const TAIL = uk(' zaraz.');
  const HEAD = uk('Dyvitsya ');
  it('refuses a terminal exclamation or question mark lost inside an autolink', () => {
    for (const mark of ['!', '?', '.', ',']) {
      expect(ok(`See <https://example.org/a${mark}> now.`, `${HEAD}<https://example.org/a${mark}>${TAIL}`)).toBe(true);
      expect(ok(`See <https://example.org/a${mark}> now.`, `${HEAD}<https://example.org/a>${TAIL}`)).toBe(false);
    }
  });

  it('refuses a terminal mark lost inside a Markdown link target', () => {
    expect(ok('See [x](https://example.org/a!) now.', `${HEAD}[x](https://example.org/a!)${TAIL}`)).toBe(true);
    expect(ok('See [x](https://example.org/a!) now.', `${HEAD}[x](https://example.org/a)${TAIL}`)).toBe(false);
  });

  it('keeps prose punctuation outside an undelimited URL', () => {
    expect(ok('See https://example.org/a! now.', `${HEAD}https://example.org/a${TAIL}`)).toBe(true);
  });
});

describe('a Markdown link destination is exactly the text between its parentheses', () => {
  const HEAD = uk('Dyvitsya ');
  const TAIL = uk(' zaraz.');
  it('keeps a closing square bracket inside the destination', () => {
    expect(ok('See [x](https://example.org/a]) now.', `${HEAD}[x](https://example.org/a])${TAIL}`)).toBe(true);
    expect(ok('See [x](https://example.org/a]) now.', `${HEAD}[x](https://example.org/a)${TAIL}`)).toBe(false);
    expect(ok('See [x](https://example.org/a) now.', `${HEAD}[x](https://example.org/a])${TAIL}`)).toBe(false);
  });

  it('keeps balanced parentheses inside the destination and ignores what follows the closing parenthesis', () => {
    expect(ok('See [x](https://example.org/a_(b)) now.', `${HEAD}[x](https://example.org/a_(b))${TAIL}`)).toBe(true);
    expect(ok('See [x](https://example.org/a_(b)) now.', `${HEAD}[x](https://example.org/a_b)${TAIL}`)).toBe(false);
  });

  it('does not read sentence punctuation after the closing parenthesis as part of the URL, in either direction', () => {
    for (const mark of ['.', ',', '!', '?', ';', ':']) {
      expect(ok('See [x](https://example.org/a). Next one.', `${HEAD}[x](https://example.org/a)${mark} ${uk('Dali.')}`)).toBe(true);
      expect(ok(`See [x](https://example.org/a)${mark} Next one.`, `${HEAD}[x](https://example.org/a). ${uk('Dali.')}`)).toBe(true);
    }
    expect(ok('See [x](https://example.org/a). Next', `${HEAD}[x](https://example.org/b). ${uk('Dali')}`)).toBe(false);
  });

  it('strips from a bare URL only trailing sentence punctuation and an unbalanced closing bracket', () => {
    expect(ok('See (https://example.org/a) now.', `${HEAD}(https://example.org/a)${TAIL}`)).toBe(true);
    expect(ok('See https://example.org/a_(b) now.', `${HEAD}https://example.org/a_(b).${TAIL}`)).toBe(true);
    expect(ok('See https://example.org/a_(b) now.', `${HEAD}https://example.org/a_b${TAIL}`)).toBe(false);
  });
});

describe('a sign is part of the number across every prefix: currency, decimal separator, whitespace', () => {
  // Written out literally, not derived from the extractor: [en spelling, uk spelling] of one value.
  const FORMS: Array<[string, string]> = [['5', '5'], ['.5', ',5'], ['0.5', '0,5'], ['5.25', '5,25']];
  const SIGNS = ['-', MINUS];
  const SPACES = ['', ' ', NBSP];
  const CURRENCIES = ['', '$', '€', '₴'];
  const directions: Array<{ name: string; pair: [string, string]; source: (n: string) => string; target: (n: string) => string; pick: (f: [string, string]) => [string, string] }> = [
    { name: 'en to uk', pair: ['en', 'uk'], source: (n) => `Balance: ${n}.`, target: (n) => `${uk('Balans: ')}${n}.`, pick: (f) => [f[0], f[1]] },
    { name: 'uk to en', pair: ['uk', 'en'], source: (n) => `${uk('Balans: ')}${n}.`, target: (n) => `Balance: ${n}.`, pick: (f) => [f[1], f[0]] },
  ];
  for (const direction of directions) {
    for (const sign of SIGNS) {
      for (const space of SPACES) {
        for (const currency of CURRENCIES) {
          for (const form of FORMS) {
            const [from, to] = direction.pick(form);
            const label = `${direction.name}: sign U+${sign.codePointAt(0)!.toString(16)} space U+${(space.codePointAt(0) ?? 0).toString(16)} currency ${JSON.stringify(currency)} number ${from}`;
            it(`${label}: refuses the lost sign, accepts the kept one`, () => {
              expect(ok(direction.source(`${sign}${space}${currency}${from}`), direction.target(`${currency}${to}`), direction.pair)).toBe(false);
              expect(ok(direction.source(`${sign}${space}${currency}${from}`), direction.target(`${sign}${space}${currency}${to}`), direction.pair)).toBe(true);
              expect(ok(direction.source(`${currency}${sign}${from}`), direction.target(`${currency}${to}`), direction.pair)).toBe(false);
              expect(ok(direction.source(`${currency}${sign}${from}`), direction.target(`${currency}${sign}${to}`), direction.pair)).toBe(true);
            });
          }
        }
      }
    }
  }

  it('pins the reported reproductions literally', () => {
    expect(ok('Balance: -$5.', `${uk('Balans: ')}$5.`)).toBe(false);
    expect(ok(`Temperature: ${MINUS}.5 ${'°'}C.`, `${uk('Temperatura: ')}.5 ${'°'}C.`)).toBe(false);
    expect(ok(`Temperature: -.5 ${'°'}C.`, `${uk('Temperatura: ')},5 ${'°'}C.`)).toBe(false);
    expect(ok(`Temperature: -.5 ${'°'}C.`, `${uk('Temperatura: ')}-,5 ${'°'}C.`)).toBe(true);
    expect(ok('Balance: $-10.00.', `${uk('Balans: ')}$10,00.`)).toBe(false);
    expect(ok('Balance: $-10.00.', `${uk('Balans: ')}$-10,00.`)).toBe(true);
  });

  it('accepts a leading-decimal spelling copied unchanged, signed or not, and still refuses a changed one', () => {
    const L = 'L';
    expect(ok(`Use .5 ${L}.`, `${uk('Vizmit')} .5 ${L}.`)).toBe(true);
    expect(ok(`Use -.5 ${L}.`, `${uk('Vizmit')} -.5 ${L}.`)).toBe(true);
    expect(ok(`${uk('Vizmit')} ,5 ${L}.`, `Use ,5 ${L}.`, ['uk', 'en'])).toBe(true);
    expect(ok(`${uk('Vizmit')} -,5 ${L}.`, `Use -,5 ${L}.`, ['uk', 'en'])).toBe(true);
    expect(ok(`Use .5 ${L}.`, `${uk('Vizmit')} ,5 ${L}.`)).toBe(true);
    expect(ok(`Use .5 ${L}.`, `${uk('Vizmit')} 0,5 ${L}.`)).toBe(true);
    expect(ok(`Use .5 ${L}.`, `${uk('Vizmit')} .6 ${L}.`)).toBe(false);
    expect(ok(`Use .5 ${L}.`, `${uk('Vizmit')} 5 ${L}.`)).toBe(false);
    expect(ok(`Use -.5 ${L}.`, `${uk('Vizmit')} .5 ${L}.`)).toBe(false);
    expect(ok(`${uk('Vizmit')} ,5 ${L}.`, `Use ,6 ${L}.`, ['uk', 'en'])).toBe(false);
    expect(ok(`${uk('Vizmit')} ,5 ${L}.`, `Use 5 ${L}.`, ['uk', 'en'])).toBe(false);
  });

  it('keeps a hyphen directly after a letter or digit as a hyphen, not a sign', () => {
    expect(ok('Range 10-20 and ISO-9001 and x-5.', `${uk('Diapazon')} 10-20 ${uk('i')} ISO-9001 ${uk('i')} x-5.`)).toBe(true);
    expect(ok('Range 10-20 items.', `${uk('Diapazon')} 10-30 ${uk('elementiv.')}`)).toBe(false);
  });
});

describe('numbers match by an exact maximum matching', () => {
  const review = {
    source: [...Array(6).fill('234'), ...Array(7).fill('0.234')].join(' and '),
    target: ['0.234', ...Array(6).fill('0,234'), ...Array(6).fill('234')].join(` ${uk('ta')} `),
  };

  it('accepts the 13-number faithful translation of the review, in several orders', () => {
    expect(ok(review.source, review.target)).toBe(true);
    const reversed = [...Array(7).fill('0.234'), ...Array(6).fill('234')].join(' and ');
    expect(ok(reversed, review.target)).toBe(true);
    const shuffledTarget = [...Array(6).fill('234'), ...Array(6).fill('0,234'), '0.234'].join(` ${uk('ta')} `);
    expect(ok(review.source, shuffledTarget)).toBe(true);
  });

  it('still refuses a dropped, an added and a changed number of that document', () => {
    expect(ok(review.source, review.target.replace(' ' + uk('ta') + ' 234', ''))).toBe(false);
    expect(ok(review.source, `${review.target} ${uk('ta')} 234`)).toBe(false);
    expect(ok(review.source, review.target.replace('0,234', '0,235'))).toBe(false);
    expect(ok(review.source, review.target.replace('0.234', '0,235'))).toBe(false);
  });

  it('finishes the worst 150-character unit under 200 ms: 25 copied multi-token spellings, faithful and corrupted', () => {
    const source = '0.234 '.repeat(25).trim();
    expect(source.length).toBeLessThanOrEqual(150);
    const head = uk('Tsina: ');
    const faithful = `${head}${source}`;
    const oneChanged = `${head}${[...Array(24).fill('0.234'), '0.235'].join(' ')}`;
    const oneDropped = `${head}${Array(24).fill('0.234').join(' ')}`;
    const oneLocalized = `${head}${[...Array(24).fill('0.234'), '0,234'].join(' ')}`;
    const started = Date.now();
    expect(ok(source, faithful)).toBe(true);
    expect(ok(source, oneLocalized)).toBe(true);
    expect(ok(source, oneChanged)).toBe(false);
    expect(ok(source, oneDropped)).toBe(false);
    expect(ok(source, `${head}${Array(26).fill('0.234').join(' ')}`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('finishes a 200-number document under 200 ms, faithful and corrupted', () => {
    const wholes = Array.from({ length: 100 }, (_, k) => String(1000 + k));
    const decimals = Array.from({ length: 100 }, (_, k) => `${k + 1}.5`);
    const source = `Items: ${[...wholes, ...decimals].join(', ')}.`;
    const target = `${uk('Pozytsiyi: ')}${[...wholes, ...decimals.map((d) => d.replace('.', ','))].join('; ')}.`;
    const dropped = `${uk('Pozytsiyi: ')}${[...wholes.slice(1), ...decimals.map((d) => d.replace('.', ','))].join('; ')}.`;
    const same = Array(200).fill('7');
    const sameSource = `Items: ${same.join(', ')}.`;
    const sameTarget = `${uk('Pozytsiyi: ')}${same.join('; ')}.`;
    const sameBroken = `${uk('Pozytsiyi: ')}${[...same.slice(1), '8'].join('; ')}.`;
    const started = Date.now();
    expect(ok(source, target)).toBe(true);
    expect(ok(source, dropped)).toBe(false);
    expect(ok(sameSource, sameTarget)).toBe(true);
    expect(ok(sameSource, sameBroken)).toBe(false);
    expect(Date.now() - started).toBeLessThan(200 * 4);
    const single = Date.now();
    expect(ok(source, target)).toBe(true);
    expect(Date.now() - single).toBeLessThan(200);
  });
});
