// Error codes of the queue package (packages/queue); messages are in queue.messages.json.
export const queueErrors = {
  unknown_kind: { status: 400 },
  invalid_item: { status: 400 },
  duplicate_kind: { status: 500 },
  stale_attempt: { status: 409 },
  fenced_batch_too_large: { status: 500 },
  fenced_write_timeout: { status: 503 },
  connection_wait_timeout: { status: 503 },
  startup_hook_failed: { status: 500 },
  invalid_rows: { status: 500 },
  not_fenced: { status: 500 },
  not_a_transaction: { status: 500 },
  isolation_not_supported: { status: 500 },
  unit_after_finalize: { status: 409 },
};
