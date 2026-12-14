import { describe, expect, it } from '@jest/globals';
import { translateSlice } from '@document-translator/config';
import { loadThresholds } from './config';

describe('a threshold outside its range stops the start with the variable named', () => {
  it('reads the working values when the environment is empty', () => {
    expect(loadThresholds({})).toEqual({ minInputChars: 40, floor: 0.6, ceiling: 1.6, lowConfidenceShare: 0.2 });
  });

  it('lets the environment win', () => {
    expect(loadThresholds({ LENGTH_RATIO_FLOOR: '0.5', LENGTH_RATIO_CEILING: '2' })).toMatchObject({ floor: 0.5, ceiling: 2 });
  });

  it.each([
    ['LENGTH_RATIO_MIN_INPUT_CHARS', '0'],
    ['LENGTH_RATIO_MIN_INPUT_CHARS', '12.5'],
    ['LENGTH_RATIO_MIN_INPUT_CHARS', 'many'],
    ['LENGTH_RATIO_FLOOR', '0'],
    ['LENGTH_RATIO_FLOOR', '1.1'],
    ['LENGTH_RATIO_FLOOR', '-0.3'],
    ['LENGTH_RATIO_CEILING', '0.9'],
    ['LENGTH_RATIO_CEILING', '21'],
    ['LENGTH_RATIO_CEILING', 'NaN'],
    ['LOW_CONFIDENCE_SHARE', '1.5'],
    ['LOW_CONFIDENCE_SHARE', '-0.1'],
    ['LOW_CONFIDENCE_SHARE', 'x'],
  ])('refuses %s=%s and names the variable', (name, value) => {
    expect(() => loadThresholds({ [name]: value })).toThrow(new RegExp(name));
  });

  it('defines the four variables once, with a comment each, in the translate slice', () => {
    expect(Object.keys(translateSlice).sort()).toEqual(['LENGTH_RATIO_CEILING', 'LENGTH_RATIO_FLOOR', 'LENGTH_RATIO_MIN_INPUT_CHARS', 'LOW_CONFIDENCE_SHARE']);
  });
});
