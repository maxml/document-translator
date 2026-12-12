import { describe, expect, it } from '@jest/globals';
import { translateSlice } from '@document-translator/config';
import { acceptTranslation } from './accepted-translation';
import { loadThresholds, processThresholds, startThresholds } from './config';
import { WORKING_ENV, block, uk } from './test-support';

const NAMES = Object.keys(WORKING_ENV);

describe('a threshold missing or outside its range stops the start with the variable named', () => {
  it('reads the values of the environment', () => {
    expect(loadThresholds(WORKING_ENV)).toEqual({ minInputChars: 40, floor: 0.6, ceiling: 1.6, lowConfidenceShare: 0.2 });
  });

  it('lets each variable decide its own field', () => {
    expect(loadThresholds({ ...WORKING_ENV, LENGTH_RATIO_FLOOR: '0.5', LENGTH_RATIO_CEILING: '2' })).toMatchObject({ floor: 0.5, ceiling: 2 });
  });

  it('has no default: an empty environment is refused and names a variable', () => {
    expect(() => loadThresholds({})).toThrow(/LENGTH_RATIO_MIN_INPUT_CHARS/);
  });

  it.each(NAMES)('refuses %s when it is missing', (name) => {
    const env: Record<string, string | undefined> = { ...WORKING_ENV };
    delete env[name];
    expect(() => loadThresholds(env)).toThrow(new RegExp(name));
  });

  it.each(NAMES)('refuses %s when it is empty or undefined', (name) => {
    expect(() => loadThresholds({ ...WORKING_ENV, [name]: '' })).toThrow(new RegExp(name));
    expect(() => loadThresholds({ ...WORKING_ENV, [name]: undefined })).toThrow(new RegExp(name));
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
    expect(() => loadThresholds({ ...WORKING_ENV, [name]: value })).toThrow(new RegExp(name));
  });

  it('defines the four variables once, with a comment each and no local default, in the translate slice', () => {
    expect(Object.keys(translateSlice).sort()).toEqual(['LENGTH_RATIO_CEILING', 'LENGTH_RATIO_FLOOR', 'LENGTH_RATIO_MIN_INPUT_CHARS', 'LOW_CONFIDENCE_SHARE']);
    for (const variable of Object.values(translateSlice)) expect((variable as { local?: string }).local).toBeUndefined();
  });
});

describe('the start validates every threshold before any block is processed', () => {
  const source = block('Use 512 MB of memory for the cache and keep it warm.');
  const text = uk('Vykorystajte 512 MB pamyati dlya keshu ta trymajte joho hotovym.');

  it('refuses to process a block while the thresholds were never started', () => {
    expect(() => acceptTranslation({ block: source, sourceLanguage: 'en', language: 'uk', text })).toThrow(/threshold/i);
  });

  it('fails the start naming the variable, and a failed start leaves nothing started', () => {
    expect(() => startThresholds({ ...WORKING_ENV, LENGTH_RATIO_CEILING: undefined })).toThrow(/LENGTH_RATIO_CEILING/);
    expect(() => processThresholds()).toThrow(/threshold/i);
  });

  it('after a good start the same call judges the block with the started values', () => {
    expect(startThresholds(WORKING_ENV)).toEqual({ minInputChars: 40, floor: 0.6, ceiling: 1.6, lowConfidenceShare: 0.2 });
    expect(acceptTranslation({ block: source, sourceLanguage: 'en', language: 'uk', text }).ok).toBe(true);
  });
});
