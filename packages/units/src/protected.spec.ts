import { describe, expect, it } from '@jest/globals';
import { UnitsError, joinUnits, splitDocument } from './index';
import { checkSplit } from './invariants';
import { blockWith, documentOf, generateDocument } from './test-support';

const OPEN = String.fromCodePoint(0x27e6);
const CLOSE = String.fromCodePoint(0x27e7);

describe('protected spans', () => {
  const url = 'https://example.com/docs/a_very_long_path/that/goes/on/and/on/and/on/and/on/and/on/and/on/and/on/and/on/and/on/and/on/page.html?x=1&y=$&';
  const block = blockWith('0', 'paragraph', ['Read the ', { code: '`npm install`' }, ' guide at ', { code: url }, ' before you start. Then run ', { code: '`$& $1 $$`' }, ' once.']);

  it('keeps the spans out of the engine text and restores them exactly', () => {
    const units = splitDocument(documentOf([block]));
    expect(units.length).toBe(1);
    const unit = units[0]!;
    expect(unit.engineText).not.toContain('npm');
    expect(unit.engineText).not.toContain('example.com');
    expect(unit.engineText).toContain(`${OPEN}1${CLOSE}`);
    expect(unit.engineText.length).toBeLessThan(block.text.length);
    expect(unit.assemble(unit.engineText)).toBe(block.text);
    const out = unit.assemble(`Prochytajte ${OPEN}1${CLOSE} posibnyk ${OPEN}2${CLOSE} pered ${OPEN}3${CLOSE}.`);
    expect(out).toBe(`Prochytajte \`npm install\` posibnyk ${url} pered \`$& $1 $$\`.`);
  });

  it('never cuts inside a span, even a long one, and a span counts as its placeholder only', () => {
    const doc = documentOf([block]);
    expect(checkSplit(doc, splitDocument(doc, { maxChars: 30 }), 30)).toEqual([]);
    for (let seed = 1; seed <= 300; seed++) {
      const generated = generateDocument(seed);
      expect(checkSplit(generated, splitDocument(generated, { maxChars: 40 }), 40)).toEqual([]);
    }
  });

  it('refuses an answer that lost, repeated or invented a placeholder', () => {
    const unit = splitDocument(documentOf([block]))[0]!;
    const lost = `a ${OPEN}1${CLOSE} b ${OPEN}2${CLOSE}`;
    const repeated = `${OPEN}1${CLOSE} ${OPEN}1${CLOSE} ${OPEN}2${CLOSE} ${OPEN}3${CLOSE}`;
    const invented = `${OPEN}1${CLOSE} ${OPEN}2${CLOSE} ${OPEN}3${CLOSE} ${OPEN}4${CLOSE}`;
    for (const answer of [lost, repeated, invented, 'no placeholders at all']) {
      expect(() => unit.assemble(answer)).toThrow(UnitsError);
      expect(() => unit.assemble(answer)).toThrow(/placeholder/);
    }
  });

  it('uses longer marks when the plain text already holds the mark, so a lookalike is not mistaken for a span', () => {
    const tricky = blockWith('0', 'paragraph', [`Matrix ${OPEN}1${CLOSE} and `, { code: '`code`' }, ' end.']);
    const unit = splitDocument(documentOf([tricky]))[0]!;
    expect(unit.assemble(unit.engineText)).toBe(tricky.text);
    expect(unit.engineText).toContain(`${OPEN}${OPEN}1${CLOSE}${CLOSE}`);
    const translated = unit.engineText.replace('Matrix', 'Matrytsia');
    expect(unit.assemble(translated)).toBe(tricky.text.replace('Matrix', 'Matrytsia'));
  });

  it('marks a unit that holds nothing but placeholders as not needing the engine', () => {
    const only = blockWith('0', 'paragraph', [{ code: '`a`' }, ' ', { code: '`b`' }]);
    const unit = splitDocument(documentOf([only]))[0]!;
    expect(unit.needsEngine).toBe(false);
    expect(unit.assemble(unit.engineText)).toBe('`a` `b`');
  });

  it('joins the translated parts of a long block with the source whitespace in place', () => {
    const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} with ${'`c' + i + '`'} inside.`).join(' ');
    const parts: Array<string | { code: string }> = [];
    for (const m of text.matchAll(/`c\d+`|[^`]+/g)) parts.push(m[0].startsWith('`') ? { code: m[0] } : m[0]);
    const doc = documentOf([blockWith('0', 'paragraph', parts)]);
    const units = splitDocument(doc);
    expect(units.length).toBeGreaterThan(5);
    const results = new Map(units.map((u) => [u.id, u.assemble(u.engineText.replace(/Sentence number/g, 'Rechennia nomer'))]));
    expect(joinUnits(units, results).get(doc.blocks[0]!.id)).toBe(text.replace(/Sentence number/g, 'Rechennia nomer'));
    results.delete(units[2]!.id);
    expect(() => joinUnits(units, results)).toThrow(/no translation/);
  });
});
