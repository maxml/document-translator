// The hard maximum of one translation unit. Defined once, here; the default is the value recorded in the unit size
// record (ADR 0019): a margin under the lowest edge at which the engine started to lose digit groups.
import { defineSlice, readSlice } from './slice';

/** The smallest hard maximum a deployment may set: room for a few placeholders and a few words. */
export const MIN_UNIT_MAX_CHARS = 20;

const asUnitLimit = (raw: string): number => {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(value) || value < MIN_UNIT_MAX_CHARS) {
    throw new Error(`Invalid unit maximum "${raw}": expected a whole number of at least ${MIN_UNIT_MAX_CHARS}`);
  }
  return value;
};

export const unitsSlice = defineSlice({
  UNIT_MAX_CHARS: {
    comment: 'Hard maximum length of one translation unit sent to the engine, in characters',
    parse: asUnitLimit,
    local: '150',
  },
});

/** The configured hard maximum of a translation unit, read from the environment (or the local default). */
export function loadUnitLimit(env: Record<string, string | undefined> = process.env): number {
  return readSlice(unitsSlice, env).UNIT_MAX_CHARS;
}
