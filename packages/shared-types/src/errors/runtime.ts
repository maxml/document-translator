// Error codes of the worker runtime (apps/worker/src/runtime); messages are in runtime.messages.json.
export const runtimeErrors = {
  handler_deadline_exceeded: { status: 504 },
  job_deadline_exceeded: { status: 504 },
  delivery_limit: { status: 500 },
  handler_failed: { status: 500 },
  unit_dead: { status: 500 },
};
