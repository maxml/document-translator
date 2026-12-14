import { createHash } from 'node:crypto';

/**
 * One JSON line per event of a PDF run, on stdout, with ids and numbers only: never document text, never the token
 * (the run is named by a digest of it, which the engine service writes the same way).
 */
export function runIdOf(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 12);
}

export type PdfRunEvent = 'pdf_run_started' | 'pdf_run_ended' | 'pdf_run_failed' | 'pdf_run_retry';

export function logPdfRun(event: PdfRunEvent, fields: { jobId: string; runId: string; [key: string]: string | number | boolean | null }): void {
  const { jobId, runId, ...rest } = fields;
  process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), event, job_id: jobId, run_id: runId, ...rest })}\n`);
}
