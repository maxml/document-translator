export type QueueErrorCode =
  | 'unknown_kind'
  | 'invalid_item'
  | 'duplicate_kind'
  | 'stale_attempt'
  | 'fenced_batch_too_large'
  | 'fenced_write_timeout'
  | 'connection_wait_timeout'
  | 'startup_hook_failed'
  | 'invalid_rows'
  | 'not_fenced'
  | 'not_a_transaction'
  | 'isolation_not_supported'
  | 'unit_after_finalize';

export interface QueueErrorDetails {
  heldRetryCount?: number;
  currentRetryCount?: number | null;
  itemId?: string;
  paths?: string[];
  hook?: string;
  cause?: unknown;
}

export class QueueError extends Error {
  readonly code: QueueErrorCode;
  readonly heldRetryCount?: number;
  readonly currentRetryCount?: number | null;
  readonly itemId?: string;
  readonly paths?: string[];
  readonly hook?: string;

  constructor(code: QueueErrorCode, message: string, details: QueueErrorDetails = {}) {
    super(message, details.cause !== undefined ? { cause: details.cause } : undefined);
    this.name = 'QueueError';
    this.code = code;
    if (details.heldRetryCount !== undefined) this.heldRetryCount = details.heldRetryCount;
    if (details.currentRetryCount !== undefined) this.currentRetryCount = details.currentRetryCount;
    if (details.itemId !== undefined) this.itemId = details.itemId;
    if (details.paths !== undefined) this.paths = details.paths;
    if (details.hook !== undefined) this.hook = details.hook;
  }
}
