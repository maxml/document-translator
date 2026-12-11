import { randomUUID } from 'node:crypto';
import {
  setupLedgerEnv,
  teardownLedgerEnv,
  ledger,
  newJob,
  reserveCall,
  settleCall,
  ledgerRows,
  errCode,
} from '../test/ledger-helpers';

type Env = Awaited<ReturnType<typeof setupLedgerEnv>>;

// m-a prices both components (see the helpers); m-free-out prices input only.
const PRICES = {
  'm-a': { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 6000000 },
  'm-free-out': { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 0 },
  'm-free': { inputMicrosPerMillion: 0, outputMicrosPerMillion: 0 },
};

describe('settle with partly reported usage', () => {
  let env: Env;
  beforeAll(async () => {
    env = await setupLedgerEnv();
  });
  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  const costOf = async (usage: Record<string, unknown>) => {
    const jobId = await newJob(env);
    const subjectId = randomUUID();
    await reserveCall(env, { jobId, subjectId, stage: 'improve', estimatedCostMicros: 100, capMicros: 100 });
    await settleCall(env, { jobId, subjectId, stage: 'improve', attempt: 1, status: 'success', ...usage }, PRICES);
    const settled = (await ledgerRows(env, jobId)).find((r) => r.event === 'settled');
    return { jobId, cost: settled?.cost_micros };
  };

  it('a missing output count on a model with an output price is an unknown cost that keeps the cap', async () => {
    const { jobId, cost } = await costOf({ model: 'm-a', tokensIn: 5 });
    expect(cost).toBeNull();
    const { total } = await (ledger() as any).readJobLedger(env.app, jobId);
    expect(total.unknownCostAttempts).toBe(1);
    const refused = await reserveCall(env, { jobId, subjectId: 'next', stage: 'improve', estimatedCostMicros: 1, capMicros: 100 })
      .then(() => 'ok', (e: unknown) => errCode(e));
    expect(refused).toBe('budget_exceeded');
  });

  it('a missing input count on a model with an input price is an unknown cost', async () => {
    expect((await costOf({ model: 'm-a', tokensOut: 5 })).cost).toBeNull();
  });

  it('a missing count for a component priced at zero counts as zero', async () => {
    expect((await costOf({ model: 'm-free-out', tokensIn: 5 })).cost).toBe(10);
    expect((await costOf({ model: 'm-free' })).cost).toBe(0);
  });

  it('both counts given are a known cost', async () => {
    expect((await costOf({ model: 'm-a', tokensIn: 5, tokensOut: 0 })).cost).toBe(10);
  });
});
