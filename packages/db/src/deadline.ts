import type { Prisma } from '../generated/prisma/client';

// Narrows the deadline of a job: stores the earlier of the stored moment and `at`.
// A later `at` is not an error: LEAST keeps the stored value and the statement succeeds.
// A job in a terminal state or an unknown id matches no row, so nothing changes.
// Runs on the caller's transaction client: no `$transaction` here, and errors are
// not caught, so the caller's transaction decides what happens on failure.
export async function narrowJobDeadline(
  tx: Prisma.TransactionClient,
  jobId: string,
  at: Date,
): Promise<void> {
  await tx.$executeRaw`UPDATE jobs SET deadline_at = LEAST(deadline_at, ${at}::timestamptz) WHERE id = ${jobId}::uuid AND state NOT IN ('succeeded', 'failed', 'cancelled')`;
}
