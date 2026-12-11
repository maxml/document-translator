import { randomBytes } from 'node:crypto';
import { StorageError } from './errors';

const KEY_PATTERN = /^[0-9a-f]{32}$/;

export function isStorageKeyValue(value: unknown): value is string {
  return typeof value === 'string' && value.length === 32 && KEY_PATTERN.test(value);
}

export class StorageKey {
  readonly value: string;

  constructor(value: string) {
    if (!isStorageKeyValue(value)) {
      throw new StorageError('invalid_storage_key');
    }
    this.value = value;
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

export function assertStorageKey(candidate: unknown): StorageKey {
  if (!(candidate instanceof StorageKey) || !isStorageKeyValue(candidate.value)) {
    throw new StorageError('invalid_storage_key');
  }
  return candidate;
}
