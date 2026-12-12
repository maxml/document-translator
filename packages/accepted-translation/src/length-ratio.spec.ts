import { describe, expect, it } from '@jest/globals';
import { acceptTranslation } from './accepted-translation';
import { judgeLength } from './length-ratio';
import { input, thresholds, uk } from './test-support';

const LONG = 'The translation engine reads the whole block, keeps the order of the sentences and returns the same amount of text.';

describe('a truncated output for a long input is reported and a short input is left alone', () => {
  it('reports a truncated output of a long input', () => {
    const verdict = judgeLength(LONG, uk('Dvyhun chytaye blok.'), thresholds);
    expect(verdict).toMatchObject({ ok: false, reason: 'output_too_short' });
  });

  it('reports a runaway repetition above the ceiling', () => {
    expect(judgeLength(LONG, LONG.repeat(2), thresholds)).toMatchObject({ ok: false, reason: 'output_too_long' });
  });

  it('never judges an input under the size by ratio, but an empty output is always bad', () => {
    expect(thresholds.minInputChars).toBeGreaterThan(5);
    expect(judgeLength('Save', uk('Zberehty file and more words than the input'), thresholds).ok).toBe(true);
    expect(judgeLength('Cancel all', 'X', thresholds).ok).toBe(true);
    expect(judgeLength('Save', '', thresholds)).toMatchObject({ ok: false, reason: 'empty_output' });
    expect(judgeLength(LONG, '  \n ', thresholds)).toMatchObject({ ok: false, reason: 'empty_output' });
  });

  it('judges exactly at the size and at the bounds', () => {
    const t = { ...thresholds, minInputChars: 10, floor: 0.5, ceiling: 2 };
    const ten = 'abcdefghij';
    expect(judgeLength(ten, 'abcde', t).ok).toBe(true);
    expect(judgeLength(ten, 'abcd', t).ok).toBe(false);
    expect(judgeLength(ten, 'a'.repeat(20), t).ok).toBe(true);
    expect(judgeLength(ten, 'a'.repeat(21), t).ok).toBe(false);
    expect(judgeLength('abcdefghi', 'a', t).ok).toBe(true);
  });

  it('is applied by the check and reported with the ratio', () => {
    const result = acceptTranslation(input(LONG, uk('Dvyhun chytaye blok.')));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reasons).toContain('output_too_short');
      expect(result.ratio).toBeLessThan(thresholds.floor);
    }
    expect(acceptTranslation(input('Save', uk('Zberehty'))).ok).toBe(true);
  });

  it('accepts the length of real passing rows of the sweep (ratios 0.77 to 1.27)', () => {
    const source = 'a'.repeat(100);
    for (const ratio of [0.77, 0.9, 1.04, 1.17, 1.27]) {
      expect(judgeLength(source, 'b'.repeat(Math.round(100 * ratio)), thresholds).ok).toBe(true);
    }
  });
});
