// The one place a worker log line is built. A line is one JSON object with the envelope of the logger package
// (`ts`, `level`, `service`, `msg`) so that `grep '"level":"error"'` finds a failing worker, and an error code is
// written as `err.code`, nested under `err` as the logger package writes it, so `grep '"code":"unit_dead"'` finds a
// dead unit in the worker and the API output alike. The event fields (`event`, `itemId`, `kind`, `jobId`, ...) follow
// as the caller gave them. It lives in the translate package because the stages write lines too (the worker's
// runtime re-exports it), so every line of the worker has one shape.

const ERROR_EVENTS = new Set([
  'failure_not_recorded',
  'fetch_failed',
  'job_reaper_failed',
  'handler_failed',
  'handler_deadline_exceeded',
  'unit_dead',
  'result_store_failed',
]);

// An event nobody listed is a warning, never info: a new failure must not hide below the level an operator greps.
function levelOf(event: unknown): 'error' | 'warn' {
  return typeof event === 'string' && ERROR_EVENTS.has(event) ? 'error' : 'warn';
}

export function formatLogLine(line: Record<string, unknown>, now: Date): string {
  // The envelope is written last-wins by this function: no field of the event can replace it.
  const out: Record<string, unknown> = { ...line };
  for (const key of ['code', 'err']) delete out[key];
  out.ts = now.toISOString();
  out.level = levelOf(line.event);
  out.service = 'worker';
  out.msg = typeof line.event === 'string' ? line.event : 'worker event';
  if (typeof line.code === 'string') out.err = { code: line.code };
  return JSON.stringify(out) + '\n';
}
