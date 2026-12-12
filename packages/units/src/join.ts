import { UnitsError } from './errors';
import type { Unit } from './unit';

/**
 * Joins the translated units back into one text per block. `results` maps a unit id to the assembled text of that
 * unit (the output of unit.assemble, protected spans already back in place). Blocks come out in document order. A
 * unit with no result is refused.
 */
export function joinUnits(units: readonly Unit[], results: ReadonlyMap<string, string>): Map<string, string> {
  const joined = new Map<string, string>();
  for (const unit of units) {
    const text = results.get(unit.id);
    if (text === undefined) throw new UnitsError('missing_unit_result', `${unit.blockId} part ${unit.index + 1} of ${unit.count}`);
    joined.set(unit.blockId, (joined.get(unit.blockId) ?? '') + text);
  }
  return joined;
}

/** The source text of every block as the units hold it; with nothing translated this is the block text. */
export function joinSource(units: readonly Unit[]): Map<string, string> {
  return joinUnits(units, new Map(units.map((u) => [u.id, u.text])));
}
