import messages from './storage.messages.json';

export const STORAGE_ERROR_CODES = [
  'storage_full',
  'invalid_storage_key',
  'storage_not_found',
  'storage_write_failed',
] as const;

export type StorageErrorCode = (typeof STORAGE_ERROR_CODES)[number];

const MESSAGES: Record<StorageErrorCode, { message: string; next_step: string }> = messages;

export function storageErrorMessage(code: StorageErrorCode): string {
  return MESSAGES[code].message;
}

export function storageErrorNextStep(code: StorageErrorCode): string {
  return MESSAGES[code].next_step;
}
