import {
  errCode, ledger, ledgerRows, newJob, reserveCall, setupLedgerEnv, settleCall, teardownLedgerEnv, testingEntry,
} from '../test/ledger-helpers';

// Review round 1 of the ledger: each test states a property of the cap that the ledger must hold
// whatever the caller passes, at the function every reservation and settlement goes through.

const STAGE = 'improve';
const CAP = 100;

// Committed cost of a job as the cap rule defines it: per attempt the settled known cost, else the estimate.
function committed(rows: any[]): number {
  const keys = new Set(rows.map((r) => `${r.subject_id}|${r.turn_index}|${r.stage}|${r.attempt}`));
  let total = 0;
  for (const key of keys) {
    const group = rows.filter((r) => `${r.subject_id}|${r.turn_index}|${r.stage}|${r.attempt}` === key);
    const settled = group.find((r) => r.event === 'settled' && r.cost_micros !== null);
    const reserved = group.find((r) => r.event === 'reserved');
    total += settled ? settled.cost_micros : reserved.estimated_cost_micros;
  }
  return total;
}

const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => errCode(e) ?? String(e));

describe('ledger review findings (integration)', () => {
  let env: Awaited<ReturnType<typeof setupLedgerEnv>>;
  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  test('a success settled with a priced model and no usage is not counted as free', async () => {
    const jobId = await newJob(env);
    await reserveCall(env, { jobId, subjectId: 'A', stage: STAGE, estimatedCostMicros: CAP, capMicros: CAP });
    // The provider answered but reported no usage: the cost of the call is not known.
    await settleCall(env, { jobId, subjectId: 'A', stage: STAGE, attempt: 1, status: 'success', model: 'm-a' });

    const { total } = await ledger().readJobLedger(env.app, jobId);
    expect(total.unknownCostAttempts).toBe(1);
    // The unknown cost keeps the estimate in the cap, so the job has no budget left.
    expect(await outcome(reserveCall(env, { jobId, subjectId: 'B', stage: STAGE, estimatedCostMicros: 1, capMicros: CAP })))
      .toBe('budget_exceeded');
  });

  test('a reservation whose transaction snapshot predates a committed reservation cannot pass the cap', async () => {
    for (let round = 0; round < 5; round++) {
      const jobId = await newJob(env);
      const stale = env.app.$transaction(async (tx: any) => {
        await tx.$queryRaw`SELECT 1`; // the transaction's snapshot is taken here
        await reserveCall(env, { jobId, subjectId: 'first', stage: STAGE, estimatedCostMicros: 60, capMicros: CAP });
        return ledger().reserve(testingEntry().makeFencedTx(tx), {
          jobId, subjectId: 'second', turnIndex: 0, stage: STAGE, estimatedCostMicros: 60, capMicros: CAP,
        });
      }, { isolationLevel: 'RepeatableRead', timeout: 30000, maxWait: 30000 });
      await outcome(stale); // refused or aborted are both fine; what matters is the ledger afterwards
      const rows = await ledgerRows(env, jobId);
      expect({ round, committed: committed(rows) }).toEqual({ round, committed: 60 });
    }
  });
});
