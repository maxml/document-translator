import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSlice } from './slice';
import { translateSlice } from './translate';

const ENV_EXAMPLE = join(__dirname, '../../../../.env.example');
const WORKING: Record<string, string> = {
  LENGTH_RATIO_MIN_INPUT_CHARS: '40',
  LENGTH_RATIO_FLOOR: '0.6',
  LENGTH_RATIO_CEILING: '1.6',
  LOW_CONFIDENCE_SHARE: '0.2',
};

describe('the translate slice has no silent default', () => {
  it('reads the four variables from the environment', () => {
    expect(readSlice(translateSlice, WORKING)).toEqual({
      LENGTH_RATIO_MIN_INPUT_CHARS: 40,
      LENGTH_RATIO_FLOOR: 0.6,
      LENGTH_RATIO_CEILING: 1.6,
      LOW_CONFIDENCE_SHARE: 0.2,
    });
  });

  it.each(Object.keys(WORKING))('refuses a missing or empty %s and names it', (name) => {
    const missing: Record<string, string | undefined> = { ...WORKING };
    delete missing[name];
    expect(() => readSlice(translateSlice, missing)).toThrow(new RegExp(name));
    expect(() => readSlice(translateSlice, { ...WORKING, [name]: '' })).toThrow(new RegExp(name));
  });

  it('keeps the working values in the development template, where the compose services read them', () => {
    const template = readFileSync(ENV_EXAMPLE, 'utf8');
    for (const [name, value] of Object.entries(WORKING)) expect(template).toContain(`\n${name}=${value}\n`);
  });
});
