// Error codes of the intake package (packages/intake); messages are in intake.messages.json.
// Plan limit refusals come from the plans catalogue, `unsupported_type` and the file reading refusals from the
// formats catalogue and `account_blocked` from the auth catalogue; they are not declared again here.
export const intakeErrors = {
  empty_file: { status: 400 },
  file_too_large: { status: 413 },
  unsupported_language: { status: 422 },
  same_language: { status: 422 },
  source_language_required: { status: 400 },
  idempotency_conflict: { status: 409 },
  invalid_intake_request: { status: 400 },
  job_not_found: { status: 404 },
  output_not_ready: { status: 409 },
  job_failed: { status: 409 },
};
