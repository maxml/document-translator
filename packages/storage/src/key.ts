import { randomBytes } from 'node:crypto';
import { StorageError } from './errors';

const KEY_PATTERN = /^[0-9a-f]{32}$/;

export function isStorageKeyValue(value: unknown): value is string {
  return typeof value === 'string' && value.length === 32 && KEY_PATTERN.test(value);
}

// Brand: only the constructor below adds an instance here, with the validated value it was built from.
const minted = new WeakMap<object, string>();

export class StorageKey {
  readonly value: string;

  constructor(value: string) {
    if (!isStorageKeyValue(value)) {
      throw new StorageError('invalid_storage_key');
    }
    this.value = value;
    minted.set(this, value);
    Object.freeze(this);
  }

  toString(): string {
    return this.value;
  }
}

export function storageKey(value: string): StorageKey {
  return new StorageKey(value);
}

export function newStorageKey(): StorageKey {
  return new StorageKey(randomBytes(16).toString('hex'));
}

// Returns the value the constructor validated. A caller uses this string and never re-reads `key.value`.
export function assertStorageKey(candidate: unknown): string {
  const value = typeof candidate === 'object' && candidate !== null ? minted.get(candidate) : undefined;
  if (value === undefined || !isStorageKeyValue(value)) {
    throw new StorageError('invalid_storage_key');
  }
  return value;
}
