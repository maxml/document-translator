import { describe, expect, it } from '@jest/globals';
import { loadUnitLimit } from '@document-translator/config';
import { UnitsError, createUnit, splitDocument } from './index';
import type { UnitParts } from './index';
import { blockWith, documentOf, generateDocument, randomText, rng } from './test-support';
import { checkSplit } from './invariants';

const MAX = loadUnitLimit({});

function parts(engineText: string, maxChars = MAX): UnitParts {
  return { blockId: 'b', index: 0, count: 1, start: 0, end: engineText.length, prefix: '', suffix: '', core: engineText, engineText, spans: [], open: String.fromCodePoint(0x27e6), close: String.fromCodePoint(0x27e7), maxChars };
}

describe('the hard maximum', () => {
  it('is the configured default of 150 characters', () => {
    expect(MAX).toBe(150);
  });

  it('refuses to construct a unit longer than the maximum', () => {
    expect(() => createUnit(parts('x'.repeat(MAX + 1), MAX + 1))).toThrow(UnitsError);
    expect(() => createUnit(parts('x'.repeat(MAX + 1), MAX + 1))).toThrow(/hard maximum/);
    expect(createUnit(parts('x'.repeat(MAX))).engineText).toHaveLength(MAX);
  });

  it('refuses a unit over the configured maximum even when the caller names a larger size', () => {
    expect(() => createUnit(parts('x'.repeat(31), 1000), { UNIT_MAX_CHARS: '30' })).toThrow(UnitsError);
    expect(() => createUnit(parts('x'.repeat(30), 1000), { UNIT_MAX_CHARS: '30' })).not.toThrow();
  });

  it('refuses a unit over the size the caller asked for', () => {
    expect(() => createUnit(parts('x'.repeat(41), 40))).toThrow(UnitsError);
  });

  it('refuses a requested size above the hard maximum and one too small for a placeholder', () => {
    const doc = documentOf([blockWith('0', 'paragraph', ['text'])]);
    expect(() => splitDocument(doc, { maxChars: MAX + 1 })).toThrow(/above the hard maximum/);
    const withCode = documentOf([blockWith('0', 'paragraph', ['see ', { code: 'x' }])]);
    expect(() => splitDocument(withCode, { maxChars: 2 })).toThrow(/placeholder/);
  });

  it('follows the configured maximum', () => {
    const doc = documentOf([blockWith('0', 'paragraph', ['word '.repeat(60)])]);
    const units = splitDocument(doc, { env: { UNIT_MAX_CHARS: '40' } });
    expect(units.length).toBeGreaterThan(5);
    expect(Math.max(...units.map((u) => u.engineText.length))).toBeLessThanOrEqual(40);
  });

  it('a 5000-character unpunctuated input is split within the limit with no character lost', () => {
    for (const flavour of ['unpunctuated', 'nospace', 'cyrillic'] as const) {
      const text = randomText(rng(7), 6000, flavour).replace(/[.!?]/g, '').split(String.fromCodePoint(0x3002)).join('').slice(0, 5000);
      expect(text).toHaveLength(5000);
      const doc = documentOf([blockWith('0', 'paragraph', [text])]);
      const units = splitDocument(doc);
      expect(units.length).toBeGreaterThanOrEqual(Math.ceil(5000 / MAX));
      for (const u of units) expect(u.engineText.length).toBeLessThanOrEqual(MAX);
      expect(units.map((u) => u.text).join('')).toBe(text);
      expect(units.reduce((n, u) => n + u.text.length, 0)).toBe(5000);
      expect(checkSplit(doc, units, MAX)).toEqual([]);
    }
  });

  it('holds the limit on generated documents', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const doc = generateDocument(seed);
      expect(checkSplit(doc, splitDocument(doc), MAX)).toEqual([]);
      expect(checkSplit(doc, splitDocument(doc, { maxChars: 25 }), 25)).toEqual([]);
    }
  });
});
