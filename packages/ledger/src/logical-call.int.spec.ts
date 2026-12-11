import {
  ledger,
  ledgerRows,
  newJob,
  reserveCall,
  setupLedgerEnv,
  settleCall,
  teardownLedgerEnv,
} from '../test/ledger-helpers';

type Env = Awaited<ReturnType<typeof setupLedgerEnv>>;

const find = (
  env: Env,
  jobId: string,
  subjectId: string,
  stage: string,
  turnIndex?: number,
): Promise<any> => (ledger() as any).findSettledSuccess(env.app, { jobId, subjectId, stage, turnIndex });

async function freshJob(env: Env): Promise<string> {
  const job: any = await newJob(env);
  return typeof job === 'string' ? job : job.id;
}

describe('logical call identity in the ledger', () => {
  let env: Env;
  beforeAll(async () => {
    env = await setupLedgerEnv();
  });
  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  const reserve = async (jobId: string, subjectId: string, stage: string, extra: object = {}): Promise<number> =>
    ((await reserveCall(env, { jobId, subjectId, stage, ...extra } as any)) as any).attempt;
  const settle = (jobId: string, subjectId: string, stage: string, attempt: number, extra: object = {}): Promise<unknown> =>
    settleCall(env, { jobId, subjectId, stage, attempt, status: 'success', ...extra } as any) as Promise<unknown>;

  it('an error-settled attempt and an abandoned attempt are each followed by a new attempt that settles once with success', async () => {
    const jobId = await freshJob(env);
    expect(await reserve(jobId, 'u-err', 'engine')).toBe(1);
    await settle(jobId, 'u-err', 'engine', 1, { status: 'error', errorCode: 'timeout' });
    expect((await find(env, jobId, 'u-err', 'engine')) ?? null).toBeNull();
    expect(await reserve(jobId, 'u-err', 'engine')).toBe(2);
    await settle(jobId, 'u-err', 'engine', 2, { tokensIn: 5, tokensOut: 0, model: 'm-a' });
    expect(await find(env, jobId, 'u-err', 'engine')).toMatchObject({ attempt: 2, status: 'success' });
    expect(await reserve(jobId, 'u-gone', 'engine')).toBe(1);
    expect((await find(env, jobId, 'u-gone', 'engine')) ?? null).toBeNull();
    expect(await reserve(jobId, 'u-gone', 'engine')).toBe(2);
    await settle(jobId, 'u-gone', 'engine', 2);
    expect(await find(env, jobId, 'u-gone', 'engine')).toMatchObject({ attempt: 2 });
    const rows: any[] = await ledgerRows(env, jobId);
    for (const s of ['u-err', 'u-gone']) {
      const mine = rows.filter((r) => r.subject_id === s);
      expect(mine.filter((r) => r.event === 'settled' && r.status === 'success')).toHaveLength(1);
      expect(mine.filter((r) => r.event === 'reserved')).toHaveLength(2);
    }
  });

  it('a call that only ever failed is never answered', async () => {
    const jobId = await freshJob(env);
    const attempts: number[] = [];
    for (let round = 0; round < 3; round++) {
      const attempt = await reserve(jobId, 'u-fail', 'engine');
      attempts.push(attempt);
      await settle(jobId, 'u-fail', 'engine', attempt, { status: 'error', errorCode: 'timeout' });
      expect((await find(env, jobId, 'u-fail', 'engine')) ?? null).toBeNull();
    }
    expect(attempts).toEqual([1, 2, 3]);
  });

  it('a success keeps answering after a later abandoned attempt', async () => {
    const jobId = await freshJob(env);
    expect(await reserve(jobId, 'u-ok', 'engine')).toBe(1);
    await settle(jobId, 'u-ok', 'engine', 1);
    expect(await reserve(jobId, 'u-ok', 'engine')).toBe(2);
    expect(await find(env, jobId, 'u-ok', 'engine')).toMatchObject({ attempt: 1, status: 'success' });
  });

  it('two units with equal text, two bridged blocks and a detection call of one job are separate logical calls', async () => {
    const jobId = await freshJob(env);
    const text = 'identical sentence';
    expect(await reserve(jobId, 'unit-1', 'engine', { text })).toBe(1);
    expect(await reserve(jobId, 'unit-2', 'engine', { text })).toBe(1);
    await settle(jobId, 'unit-1', 'engine', 1, { text });
    expect(await find(env, jobId, 'unit-1', 'engine')).toMatchObject({ attempt: 1 });
    expect((await find(env, jobId, 'unit-2', 'engine')) ?? null).toBeNull();
    expect(await reserve(jobId, 'block-1', 'engine', { text })).toBe(1);
    expect(await reserve(jobId, 'block-2', 'engine', { text })).toBe(1);
    await settle(jobId, 'block-1', 'engine', 1, { text });
    expect((await find(env, jobId, 'block-2', 'engine')) ?? null).toBeNull();
    expect(await reserve(jobId, jobId, 'detect')).toBe(1);
    await settle(jobId, jobId, 'detect', 1);
    expect(await find(env, jobId, jobId, 'detect')).toMatchObject({ attempt: 1, status: 'success' });
    expect((await find(env, jobId, jobId, 'engine')) ?? null).toBeNull();
    expect(await reserve(jobId, 'unit-1', 'improve')).toBe(1);
    expect((await find(env, jobId, 'unit-1', 'improve')) ?? null).toBeNull();
  });

  it('a turn index and a job make separate logical calls', async () => {
    const jobId = await freshJob(env);
    expect(await reserve(jobId, 'unit-1', 'improve', { turnIndex: 0 })).toBe(1);
    await settle(jobId, 'unit-1', 'improve', 1, { turnIndex: 0 });
    expect(await reserve(jobId, 'unit-1', 'improve', { turnIndex: 1 })).toBe(1);
    expect((await find(env, jobId, 'unit-1', 'improve', 1)) ?? null).toBeNull();
    expect(await find(env, jobId, 'unit-1', 'improve', 0)).toMatchObject({ attempt: 1 });
    await settle(jobId, 'unit-1', 'improve', 1, { turnIndex: 1 });
    expect(await find(env, jobId, 'unit-1', 'improve', 1)).toMatchObject({ attempt: 1 });
    expect(await find(env, jobId, 'unit-1', 'improve', 0)).toMatchObject({ attempt: 1 });
    expect(await reserve(jobId, 'msg-1', 'chat', { turnIndex: 2 })).toBe(1);
    await settle(jobId, 'msg-1', 'chat', 1, { turnIndex: 2 });
    expect(await find(env, jobId, 'msg-1', 'chat', 2)).toMatchObject({ attempt: 1 });
    expect((await find(env, jobId, 'msg-1', 'chat', 3)) ?? null).toBeNull();
    const other = await freshJob(env);
    expect(await reserve(other, 'unit-1', 'engine')).toBe(1);
    await settle(other, 'unit-1', 'engine', 1);
    expect(await find(env, other, 'unit-1', 'engine')).toMatchObject({ attempt: 1 });
    expect((await find(env, jobId, 'unit-1', 'engine')) ?? null).toBeNull();
  });
});
