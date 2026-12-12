import { DocumentModelError } from './errors';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const MAX_DEPTH = 64;

/** Deep copy of a plain JSON value, frozen. Refuses anything JSON cannot hold and anything that is not a plain object. */
export function freezeJson(value: unknown, depth = 0): JsonValue {
  if (depth > MAX_DEPTH) throw new DocumentModelError('invalid_json', 'nested too deeply');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DocumentModelError('invalid_json', 'non-finite number');
    return value;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => freezeJson(item, depth + 1))) as JsonValue[];
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new DocumentModelError('invalid_json', 'not a plain object');
    const out: { [key: string]: JsonValue } = {};
    for (const key of Object.keys(value as object)) {
      out[key] = freezeJson((value as Record<string, unknown>)[key], depth + 1);
    }
    return Object.freeze(out);
  }
  throw new DocumentModelError('invalid_json', typeof value);
}
