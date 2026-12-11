import {
  errCode,
  ledger,
  ledgerRows,
  newJob,
  reserveCall,
  setupLedgerEnv,
  teardownLedgerEnv,
} from '../test/ledger-helpers';

type Env = Awaited<ReturnType<typeof setupLedgerEnv>>;
type Job = Awaited<ReturnType<typeof newJob>>;

const invalidDeclarations = [
  { name: 's-missing' },
  { name: 's-undef', onUnknownOutcome: undefined },
  { name: 's-null', onUnknownOutcome: null },
  { name: 's-empty', onUnknownOutcome: '' },
  { name: 's-other', onUnknownOutcome: 'sometimes' },
  { name: 's-case', onUnknownOutcome: 'RESEND' },
  { name: 's-space', onUnknownOutcome: 'resend ' },
];

async function expectUnknownStage(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeDefined();
  expect(errCode(error)).toBe('unknown_stage');
}

describe('stage declarations and reservations', () => {
  let env: Env;

  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  const reserve = (
    job: Job,
    stage: string,
    estimatedCostMicros = 1,
    capMicros = 1_000,
  ) => reserveCall(env, { jobId: job, subjectId: 'u1', stage, estimatedCostMicros, capMicros });

  test.each(invalidDeclarations)(
    'a stage without a policy cannot be declared and an undeclared stage cannot reserve: $name',
    async (declaration) => {
      const api: any = ledger();
      expect(() => api.defineStage(declaration)).toThrow();

      const job = await newJob(env);
      await expectUnknownStage(reserve(job, declaration.name));
      expect(await ledgerRows(env, job)).toHaveLength(0);
    },
  );

  test('both policies can be declared and the declared stage can reserve', async () => {
    const api: any = ledger();
    expect(() => api.defineStage({ name: 's-ok-resend', onUnknownOutcome: 'resend' })).not.toThrow();
    expect(() => api.defineStage({ name: 's-ok-paid', onUnknownOutcome: 'outcome-unknown' })).not.toThrow();

    for (const stage of ['s-ok-resend', 's-ok-paid']) {
      const job = await newJob(env);
      expect((await reserve(job, stage)).attempt).toBe(1);
      const rows = await ledgerRows(env, job);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.stage).toBe(stage);
    }
  });

  test('an undeclared stage name is refused whatever the job and the budget', async () => {
    const job = await newJob(env);
    await expectUnknownStage(reserve(job, 'never-declared'));
    await expectUnknownStage(reserve(job, 'Engine'));
    await expectUnknownStage(reserve(job, 'never-declared', 0, 0));
    expect(await ledgerRows(env, job)).toHaveLength(0);
  });

  test('a refused undeclared reservation uses no attempt number', async () => {
    const job = await newJob(env);
    await expectUnknownStage(reserve(job, 's-late'));
    const api: any = ledger();
    api.defineStage({ name: 's-late', onUnknownOutcome: 'resend' });
    expect((await reserve(job, 's-late')).attempt).toBe(1);
  });

  test('five concurrent reservations of an undeclared stage all fail and write nothing', async () => {
    const job = await newJob(env);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => reserve(job, 's-none')),
    );
    expect(results).toHaveLength(5);
    for (const result of results) {
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') {
        expect(errCode(result.reason)).toBe('unknown_stage');
      }
    }
    expect(await ledgerRows(env, job)).toHaveLength(0);
  });
});
