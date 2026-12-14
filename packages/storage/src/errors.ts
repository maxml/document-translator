import { storageErrorMessage, type StorageErrorCode } from '@document-translator/shared-types';

export type { StorageErrorCode };

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  constructor(code: StorageErrorCode, options?: { cause?: unknown }) {
    super(storageErrorMessage(code), options);
    this.name = 'StorageError';
    this.code = code;
  }
}
