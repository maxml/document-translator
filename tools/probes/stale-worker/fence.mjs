import { fromPrisma } from './db.mjs';

export class StaleAttemptError extends Error {
  constructor({ held, current, state }) {
    super(`stale_attempt: held attempt ${held}, queue row at attempt ${current} (state ${state})`);
    this.code = 'stale_attempt';
    this.held = held;
    this.current = current;
    this.state = state;
    this.name = 'StaleAttemptError';
  }
}

export class CompleteNotAppliedError extends Error {
  constructor(affected) {
    super(`complete_not_applied: affected ${affected} rows, expected 1`);
    this.code = 'complete_not_applied';
  }
}

export async function fencedTx({ prisma, queue, job, parts, afterCheck }, body) {
  return prisma.$transaction(
    async (tx) => {
      let row;
      if (parts.lock || parts.check) {
        row = await tx.$queryRawUnsafe(
          `select state, retry_count from pgboss.job where name = $1 and id = $2::uuid${parts.lock ? ' for update' : ''}`,
          queue,
          job.id,
        );
      }
      if (parts.check && (!row?.[0] || row[0].state !== 'active' || row[0].retry_count !== job.retryCount)) {
        const currentRow = row?.[0];
        throw new StaleAttemptError({
          held: job.retryCount,
          current: currentRow?.retry_count ?? 'none',
          state: currentRow?.state ?? 'missing',
        });
      }
      if (afterCheck) await afterCheck();
      return body(tx);
    },
    { timeout: 120000, maxWait: 10000 },
  );
}

export async function fencedComplete({ prisma, boss, queue, job, parts, afterCheck }, body, output) {
  return fencedTx(
    { prisma, queue, job, parts, afterCheck },
    async (tx) => {
      if (body) await body(tx);
      const res = await boss.complete(
        queue,
        { id: job.id, retryCount: job.retryCount },
        output,
        { db: fromPrisma(tx) },
      );
      if (parts.count && res.affected !== 1) {
        throw new CompleteNotAppliedError(res.affected);
      }
      return res;
    },
    output,
  );
}
