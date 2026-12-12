// Typed environment variable slices: a slice declares the variables one component needs.

/** One environment variable: what it is, how to parse it, and an optional local value. */
export interface Variable<T> {
  comment: string;
  parse: (raw: string) => T;
  local?: string;
  /** A value written into the development template only. The reader never falls back to it. */
  example?: string;
}

export type Slice = Record<string, Variable<unknown>>;

export type Values<S extends Slice> = { [K in keyof S]: ReturnType<S[K]['parse']> };

export const asPort = (raw: string): number => {
  const port = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${raw}": expected an integer from 1 to 65535`);
  }
  return port;
};

/** Returns the same slice object, after checking that every variable is documented. */
export function defineSlice<S extends Record<string, Variable<unknown>>>(slice: S): S {
  for (const [name, variable] of Object.entries(slice)) {
    if (variable.comment.trim() === '') {
      throw new Error(`Variable ${name} must have a non-empty comment`);
    }
  }
  return slice;
}

/** Reads and parses every variable of a slice from the given environment. */
export function readSlice<S extends Slice>(
  slice: S,
  env: Record<string, string | undefined>,
): Values<S> {
  const result: Record<string, unknown> = {};
  for (const [name, variable] of Object.entries(slice)) {
    const fromEnv = env[name];
    let raw: string;
    if (fromEnv !== undefined && fromEnv !== '') {
      raw = fromEnv;
    } else if (variable.local !== undefined) {
      raw = variable.local;
    } else {
      throw new Error(`Variable ${name} has no value and no local development value`);
    }
    result[name] = variable.parse(raw);
  }
  return result as Values<S>;
}
