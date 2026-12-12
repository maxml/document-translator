import { DocumentModelError } from './errors';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const MAX_DEPTH = 64;

/** Defines an own data property. Never goes through the inherited `__proto__` setter, so any key is plain data. */
export function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

/** Refuses an array with a hole: map and friends skip holes, so an element would go unvalidated and JSON turns it into null. */
export function assertDense(array: readonly unknown[], code: 'invalid_json' | 'invalid_span' | 'invalid_block' | 'invalid_rows'): void {
  for (let i = 0; i < array.length; i++) {
    if (!(i in array)) throw new DocumentModelError(code, `hole at index ${i}`);
  }
}

/** Deep copy of a plain JSON value, frozen. Refuses anything JSON cannot hold and anything that is not a plain object. */
export function freezeJson(value: unknown, depth = 0): JsonValue {
  if (depth > MAX_DEPTH) throw new DocumentModelError('invalid_json', 'nested too deeply');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DocumentModelError('invalid_json', 'non-finite number');
    return value;
  }
  if (Array.isArray(value)) {
    assertDense(value, 'invalid_json');
    return Object.freeze(value.map((item) => freezeJson(item, depth + 1))) as JsonValue[];
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new DocumentModelError('invalid_json', 'not a plain object');
    const out: { [key: string]: JsonValue } = {};
    for (const key of Object.keys(value as object)) {
      setOwn(out, key, freezeJson((value as Record<string, unknown>)[key], depth + 1));
    }
    return Object.freeze(out);
  }
  throw new DocumentModelError('invalid_json', typeof value);
}
