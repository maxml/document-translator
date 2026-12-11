import { uniqueViolation } from '../../db/src';
import {
  connectApp,
  errCode,
  ledgerRows,
  newJob,
  race,
  reserveCall,
  settleCall,
  setupLedgerEnv,
  teardownLedgerEnv,
} from '../test/ledger-helpers';

describe('ledger integration', () => {
  let env: any;
  let columns: string[];

  async function copyColumns(): Promise<string[]> {
    const result = await env.admin.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_name = 'ledger_events'
       ORDER BY ordinal_position`,
    );
    return result.rows
      .map((row: any) => row.column_name as string)
      .filter((column: string) => column !== 'id');
  }

  function dupSql(cols: string[], overrideAttempt?: number): string {
    const names = cols.map((column) => `"${column}"`);
    const selected = cols.map((column) =>
      column === 'attempt' && overrideAttempt !== undefined
        ? String(overrideAttempt)
        : `"${column}"`,
    );
    return `INSERT INTO ledger_events (${names.join(', ')})
            SELECT ${selected.join(', ')}
            FROM ledger_events
            WHERE job_id = $1 AND attempt = 1 AND event = 'reserved'`;
  }

  async function captureRejection(promise: Promise<unknown>): Promise<any> {
    const result = await promise.then(
      () => ({ rejected: false as const }),
      (error: unknown) => ({ rejected: true as const, error }),
    );
    if (!result.rejected) throw new Error('Expected the operation to reject');
    return result.error;
  }

  beforeAll(async () => {
    env = await setupLedgerEnv();
    columns = await copyColumns();
  });

  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  test('twenty concurrent reservations of one logical call get twenty distinct attempts', async () => {
    for (let round = 0; round < 4; round++) {
      const jobId = await newJob(env);
      const results = await race(20, () =>
        reserveCall(env, { jobId, subjectId: 'u1', stage: 'improve' }),
      );
      expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
      const attempts = results.map((result: any) => result.value.attempt).sort((a: number, b: number) => a - b);
      expect(attempts).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
      const rows = await ledgerRows(env, jobId);
      const reserved = rows.filter((row: any) => row.event === 'reserved');
      expect(reserved).toHaveLength(20);
      expect(reserved.map((row: any) => row.attempt).sort((a: number, b: number) => a - b))
        .toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    }
  });

  test('twenty racing inserts of the same call id and event leave one row', async () => {
    for (let round = 0; round < 3; round++) {
      const jobId = await newJob(env);
      await reserveCall(env, { jobId, subjectId: 'u1', stage: 'improve' });
      const sql = dupSql(columns, 7);
      const clients = await Promise.all(Array.from({ length: 20 }, () => connectApp(env)));
      try {
        const outcomes = await race(20, (i: number) => clients[i].query(sql, [jobId]));
        const fulfilled = outcomes.filter((result) => result.status === 'fulfilled');
        const rejected = outcomes.filter((result) => result.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(19);
        expect(rejected.every((result: any) => errCode(result.reason) === '23505')).toBe(true);
        const reserved = (await ledgerRows(env, jobId))
          .filter((row: any) => row.event === 'reserved');
        expect(reserved).toHaveLength(2);
        expect(reserved.map((row: any) => row.attempt).sort((a: number, b: number) => a - b))
          .toEqual([1, 7]);
      } finally {
        await Promise.all(clients.map((client: any) => client.end()));
      }
    }
  });

  test('a second reserved event for one call id is refused the same way through a model call and a raw statement', async () => {
    const jobId = await newJob(env);
    await reserveCall(env, { jobId, subjectId: 'u1', stage: 'improve' });
    const before = await ledgerRows(env, jobId);
    const row = before[0] as any;
    const data: Record<string, any> = {};
    for (const [snake, originalValue] of Object.entries(row)) {
      if (snake === 'id') continue;
      const key = snake.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
      data[key] = typeof originalValue === 'bigint' ? Number(originalValue) : originalValue;
    }
    const modelError = await captureRejection(env.app.ledgerEvent.create({ data }));
    const rawError = await captureRejection(
      env.app.$executeRawUnsafe(dupSql(columns), jobId),
    );
    const modelConstraint = uniqueViolation(modelError);
    const rawConstraint = uniqueViolation(rawError);
    expect(typeof modelConstraint).toBe('string');
    expect(modelConstraint).not.toBe('');
    expect(typeof rawConstraint).toBe('string');
    expect(rawConstraint).not.toBe('');
    expect(rawConstraint).toBe(modelConstraint);
    expect(await ledgerRows(env, jobId)).toEqual(before);
  });

  test('a second settled event for one call id is refused and leaves the first untouched', async () => {
    const jobId = await newJob(env);
    const { attempt } = await reserveCall(env, { jobId, subjectId: 'u1', stage: 'improve' });
    await settleCall(env, {
      jobId, subjectId: 'u1', stage: 'improve', attempt, status: 'success',
      model: 'm-a', tokensIn: 5, tokensOut: 0,
    });
    const before = await ledgerRows(env, jobId);
    const error = await captureRejection(settleCall(env, {
      jobId, subjectId: 'u1', stage: 'improve', attempt, status: 'error',
    }));
    const constraint = uniqueViolation(error);
    expect(typeof constraint).toBe('string');
    expect(constraint).not.toBe('');
    expect(await ledgerRows(env, jobId)).toEqual(before);
    expect(before).toHaveLength(2);
  });

  test('the attempt number is one more than the reserved rows of the logical call', async () => {
    const jobId = await newJob(env);
    const first = await reserveCall(env, { jobId, subjectId: 'A', stage: 'improve' });
    expect(first.attempt).toBe(1);
    await settleCall(env, {
      jobId, subjectId: 'A', stage: 'improve', attempt: 1, status: 'error',
      errorCode: 'timeout',
    });
    expect((await reserveCall(env, { jobId, subjectId: 'A', stage: 'improve' })).attempt).toBe(2);
    expect((await reserveCall(env, { jobId, subjectId: 'A', stage: 'improve' })).attempt).toBe(3);
    expect((await reserveCall(env, { jobId, subjectId: 'B', stage: 'improve' })).attempt).toBe(1);
    expect((await reserveCall(env, { jobId, subjectId: 'A', stage: 'detect' })).attempt).toBe(1);
    expect((await reserveCall(env, {
      jobId, subjectId: 'A', stage: 'improve', turnIndex: 1,
    })).attempt).toBe(1);
    const otherJobId = await newJob(env);
    expect((await reserveCall(env, {
      jobId: otherJobId, subjectId: 'A', stage: 'improve',
    })).attempt).toBe(1);
  });

  test('text is no part of the identity and is never stored', async () => {
    const jobId = await newJob(env);
    const text = 'the same sentence zq41';
    expect((await reserveCall(env, {
      jobId, subjectId: 'u1', stage: 'improve', text,
    })).attempt).toBe(1);
    expect((await reserveCall(env, {
      jobId, subjectId: 'u2', stage: 'improve', text,
    })).attempt).toBe(1);
    const rows = await ledgerRows(env, jobId);
    expect(rows).toHaveLength(2);
    expect(rows.every((row: any) => !JSON.stringify(row).includes('zq41'))).toBe(true);
  });
});
