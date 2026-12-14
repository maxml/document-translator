import { loadUnitLimit, MIN_UNIT_MAX_CHARS, unitsSlice } from './units';
import { readSlice } from './slice';

describe('the units slice', () => {
  it('defaults to the maximum of 150 characters recorded in the unit size record', () => {
    expect(loadUnitLimit({})).toBe(150);
    expect(readSlice(unitsSlice, {}).UNIT_MAX_CHARS).toBe(150);
  });

  it('lets an environment value win and ignores an empty one', () => {
    expect(loadUnitLimit({ UNIT_MAX_CHARS: '120' })).toBe(120);
    expect(loadUnitLimit({ UNIT_MAX_CHARS: '' })).toBe(150);
  });

  it.each(['abc', '1.5', '-5', '0', String(MIN_UNIT_MAX_CHARS - 1), ' '])('rejects %j', (value) => {
    expect(() => loadUnitLimit({ UNIT_MAX_CHARS: value })).toThrow();
  });
});
