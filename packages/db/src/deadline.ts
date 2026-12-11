import type { Prisma } from '../generated/prisma/client';

// Narrows the deadline of a job: stores the earlier of the stored moment and `at`.
// The app role cannot write the deadline itself (a trigger keeps the stored value), so the change goes
// through the database function narrow_job_deadline.
// A later `at` is not an error: the function keeps the stored value and the statement succeeds.
// A job in a terminal state or an unknown id matches no row, so nothing changes.
// Runs on the caller's transaction client: no `$transaction` here, and errors are
// not caught, so the caller's transaction decides what happens on failure.
export async function narrowJobDeadline(
  tx: Prisma.TransactionClient,
  jobId: string,
  at: Date,
): Promise<void> {
  await tx.$executeRaw`SELECT public.narrow_job_deadline(${jobId}::uuid, ${at}::timestamptz)`;
}
