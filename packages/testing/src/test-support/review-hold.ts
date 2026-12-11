import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createIsolatedPostgres } from '../postgres';

// Shared body of the two reviewer worker fixtures (review-sigkill-workers.integration.test.ts).
// Runs inside a jest WORKER process: takes a per-file database,
// reports { pid, worker } to REVIEW_HOLD_DIR/<worker>.json, then holds until killed.
export async function holdInWorker(): Promise<void> {
  const dir = process.env.REVIEW_HOLD_DIR;
  if (!dir) throw new Error('REVIEW_HOLD_DIR is required');
  await createIsolatedPostgres();
  const worker = process.env.JEST_WORKER_ID ?? 'none';
  writeFileSync(join(dir, `${worker}.json`), JSON.stringify({ pid: process.pid, worker }));
  await new Promise((r) => setTimeout(r, 600_000));
}
