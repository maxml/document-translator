import { describe, expect, it } from '@jest/globals';
import { UnitsError } from './errors';
import { splitDocument } from './index';
import { CLOSE_MARK, OPEN_MARK, createUnit, restoreSpans } from './unit';
import { blockWith, documentOf } from './test-support';

const COMBINING_ACUTE = String.fromCodePoint(0x301);

function unitFor(text: string) {
  return createUnit(
    { blockId: 'b', index: 0, count: 1, start: 0, end: text.length, prefix: '', suffix: '', core: text, engineText: text, spans: [], open: OPEN_MARK, close: CLOSE_MARK, maxChars: 150 },
    {},
  );
}

describe('createUnit identity assembly', () => {
  it('reproduces every source grapheme, including whitespace carrying a combining mark', () => {
    const texts = [
      ` ${COMBINING_ACUTE}hello`,
      `hello ${COMBINING_ACUTE}`,
      ` ${COMBINING_ACUTE}hello ${COMBINING_ACUTE}`,
      `${COMBINING_ACUTE}hello`,
      `　${COMBINING_ACUTE}${COMBINING_ACUTE}x`,
    ];
    for (const text of texts) {
      const unit = unitFor(text);
      expect(unit.text).toBe(text);
      expect(unit.assemble(unit.engineText)).toBe(text);
    }
  });

  it('keeps such a grapheme through the splitter and the join as well', () => {
    const text = ` ${COMBINING_ACUTE}hello world`;
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', [text])]), { env: {} });
    expect(units.map((u) => u.assemble(u.engineText)).join('')).toBe(text);
  });

  it('refuses parts whose engine text would not assemble back to the source text', () => {
    // Surrounding whitespace claimed as part of the core cannot survive the engine round trip.
    expect(() =>
      createUnit({ blockId: 'b', index: 0, count: 1, start: 0, end: 7, prefix: '', suffix: '', core: '  hello', engineText: '  hello', spans: [], open: OPEN_MARK, close: CLOSE_MARK, maxChars: 150 }, {}),
    ).toThrow(UnitsError);
  });
});

describe('restoreSpans', () => {
  const p = (n: number): string => `${OPEN_MARK}${n}${CLOSE_MARK}`;

  it('refuses an invented placeholder when no span is expected', () => {
    expect(() => restoreSpans(`Bonjour ${p(1)}`, [], OPEN_MARK, CLOSE_MARK)).toThrow(UnitsError);
    expect(() => restoreSpans(`Bonjour ${p(1)}`, [], OPEN_MARK, CLOSE_MARK)).toThrow(/placeholder|unknown/);
    expect(restoreSpans('Bonjour', [], OPEN_MARK, CLOSE_MARK)).toBe('Bonjour');
  });

  it('checks one and several expected spans', () => {
    expect(restoreSpans(`a ${p(1)}`, ['X'], OPEN_MARK, CLOSE_MARK)).toBe('a X');
    expect(() => restoreSpans(`a ${p(1)} ${p(2)}`, ['X'], OPEN_MARK, CLOSE_MARK)).toThrow(UnitsError);
    expect(restoreSpans(`${p(2)} ${p(1)}`, ['X', 'Y'], OPEN_MARK, CLOSE_MARK)).toBe('Y X');
    expect(() => restoreSpans(`${p(1)}`, ['X', 'Y'], OPEN_MARK, CLOSE_MARK)).toThrow(UnitsError);
  });

  it('with collision-escaped marks, a plain lookalike passes and an invented escaped placeholder is refused', () => {
    const open = OPEN_MARK.repeat(2);
    const close = CLOSE_MARK.repeat(2);
    expect(restoreSpans(`Matrix ${p(1)}`, [], open, close)).toBe(`Matrix ${p(1)}`);
    expect(() => restoreSpans(`Matrix ${open}1${close}`, [], open, close)).toThrow(UnitsError);
    expect(restoreSpans(`${p(1)} ${open}1${close}`, ['X'], open, close)).toBe(`${p(1)} X`);
  });

  it('a unit without protected spans refuses an invented placeholder in the answer', () => {
    const unit = splitDocument(documentOf([blockWith('0', 'paragraph', ['Hello'])]), { env: {} })[0]!;
    expect(() => unit.assemble(`Bonjour ${p(1)}`)).toThrow(UnitsError);
    expect(() => unit.assemble(`Bonjour ${p(1)}`)).toThrow(/placeholder/);
    expect(unit.assemble('Bonjour')).toBe('Bonjour');
  });
});
