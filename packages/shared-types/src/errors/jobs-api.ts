import messages from './jobs-api.messages.json';

// Error codes of the REST API for jobs (apps/api/src/jobs); messages are in jobs-api.messages.json.
export const jobsApiErrors = {
  idempotency_key_required: { status: 400 },
  idempotency_key_invalid: { status: 400 },
  idempotency_key_reused: { status: 422 },
  idempotency_key_in_use: { status: 409 },
  job_not_found: { status: 404 },
  upload_too_large: { status: 413 },
  upload_missing: { status: 400 },
  unsupported_rendition: { status: 422 },
  output_not_ready: { status: 409 },
  intake_unavailable: { status: 503 },
  internal_error: { status: 500 },
};

export type JobsApiErrorCode = keyof typeof jobsApiErrors;

const MESSAGES: Record<JobsApiErrorCode, { message: string; next_step: string }> = messages;

export function jobsApiErrorMessage(code: JobsApiErrorCode): string {
  return MESSAGES[code].message;
}

export function jobsApiErrorNextStep(code: JobsApiErrorCode): string {
  return MESSAGES[code].next_step;
}
