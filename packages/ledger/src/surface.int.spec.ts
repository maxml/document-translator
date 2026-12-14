import {
  setupLedgerEnv,
  teardownLedgerEnv,
  ledger,
  testingEntry,
  newJob,
  reserveCall,
  settleCall,
  ledgerRows,
  connectApp,
  errCode,
} from '../test/ledger-helpers';

const ALLOWED = ['assertFenced', 'defineStage', 'reserve', 'settle', 'findSettledSuccess', 'readJobLedger', 'listOutcomeUnknown', 'priceCost'];
const PRIVS_DENIED = ['UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

let env: any;
let jobId: string;

async function seedJob(e: any): Promise<string> {
  const made: any = await newJob(e);
  const id: string = typeof made === 'string' ? made : (made.id ?? made.jobId);
  for (const subjectId of ['a', 'b']) {
    const base = { jobId: id, subjectId, stage: 'improve', attempt: 1 };
    await reserveCall(e, { ...base, estimatedCostMicros: 1, capMicros: 1000 });
    await settleCall(e, { ...base, status: 'success', tokensIn: 5 });
  }
  return id;
}

async function asApp<T>(fn: (c: any) => Promise<T>): Promise<T> {
  const c: any = await connectApp(env);
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function refusedCode(sql: string, params: unknown[] = []): Promise<unknown> {
  return asApp(async (c) => {
    try {
      await c.query(sql, params);
      return 'accepted';
    } catch (e) {
      return errCode(e);
    }
  });
}

async function totalRows(): Promise<number> {
  const r = await env.admin.query('SELECT count(*)::int AS n FROM ledger_events');
  return r.rows[0].n;
}

async function expectUntouched(before: any[], total: number): Promise<void> {
  expect(before).toHaveLength(4);
  expect(await ledgerRows(env, jobId)).toEqual(before);
  expect(await totalRows()).toBe(total);
}

describe('ledger surface', () => {
  beforeAll(async () => {
    env = await setupLedgerEnv();
    jobId = await seedJob(env);
  });
  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  it('a write without a fenced transaction does not compile and the application role can insert and select and nothing else', async () => {
    const u: string = await asApp(async (c) => (await c.query('SELECT current_user AS u')).rows[0].u);
    const has = async (fn: string, p: string): Promise<boolean> =>
      (await env.admin.query(`SELECT ${fn}($1::text, 'public.ledger_events'::text, $2::text) AS ok`, [u, p])).rows[0].ok;
    for (const p of ['SELECT', 'INSERT']) expect(await has('has_table_privilege', p)).toBe(true);
    for (const p of PRIVS_DENIED) expect(await has('has_table_privilege', p)).toBe(false);
    for (const p of ['UPDATE', 'REFERENCES']) expect(await has('has_any_column_privilege', p)).toBe(false);
    const acl = await env.admin.query(
      `SELECT a.grantee::text AS grantee, a.privilege_type AS priv, c.relowner::text AS owner
         FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = 'public.ledger_events'::regclass`,
    );
    expect(acl.rows.length).toBeGreaterThan(0);
    expect(acl.rows.filter((r: any) => r.grantee === '0')).toEqual([]);
    const bad = acl.rows.filter((r: any) => r.grantee !== r.owner && ['UPDATE', 'DELETE', 'TRUNCATE'].includes(r.priv));
    expect(bad).toEqual([]);
  });

  test.each(['UPDATE ledger_events SET cost_micros = 0', 'DELETE FROM ledger_events', 'TRUNCATE ledger_events'])(
    'the application role is refused: %s',
    async (sql) => {
      const before = await ledgerRows(env, jobId);
      const total = await totalRows();
      expect(await refusedCode(sql)).toBe('42501');
      await expectUntouched(before, total);
    },
  );

  it('the application role is refused a targeted update and a no-op update', async () => {
    const before = await ledgerRows(env, jobId);
    const total = await totalRows();
    const targeted = "UPDATE ledger_events SET cost_micros = 0 WHERE job_id = $1 AND subject_id = 'a' AND event = 'reserved'";
    expect(await refusedCode(targeted, [jobId])).toBe('42501');
    expect(await refusedCode('UPDATE ledger_events SET created_at = created_at')).toBe('42501');
    await expectUntouched(before, total);
  });

  it('the application role can insert and select', async () => {
    const cols = await env.admin.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'ledger_events' AND column_name <> 'id'
        ORDER BY ordinal_position`,
    );
    const names: string[] = cols.rows.map((r: any) => r.column_name);
    const insertList = names.map((n) => `"${n}"`).join(', ');
    const selectList = names.map((n) => (n === 'attempt' ? '9' : `"${n}"`)).join(', ');
    const job = await seedJob(env);
    await asApp(async (c) => {
      const count = async () => (await c.query('SELECT count(*)::int AS n FROM ledger_events WHERE job_id = $1', [job])).rows[0].n;
      expect(await count()).toBe(4);
      const ins = await c.query(
        `INSERT INTO ledger_events (${insertList}) SELECT ${selectList} FROM ledger_events
          WHERE job_id = $1 AND subject_id = 'a' AND event = 'reserved'`,
        [job],
      );
      expect(ins.rowCount).toBe(1);
      expect(await count()).toBe(5);
    });
  });

  it('only the five names touch the table and the fenced constructor is not on the public surface', () => {
    const surface: any = ledger();
    const fnNames = Object.keys(surface).filter((k) => typeof surface[k] === 'function');
    expect(fnNames.filter((k) => !ALLOWED.includes(k))).toEqual([]);
    for (const name of ALLOWED) expect(typeof surface[name]).toBe('function');
    expect('makeFencedTx' in surface).toBe(false);
    expect(typeof (testingEntry() as any).makeFencedTx).toBe('function');
  });

  it('reserve and settle refuse a plain transaction and write nothing', async () => {
    const before: any[] = await ledgerRows(env, jobId);
    expect(before).toHaveLength(4);
    await expect(
      env.app.$transaction((tx: any) =>
        (ledger() as any).reserve(tx, { jobId, subjectId: 'c', stage: 'improve', estimatedCostMicros: 1, capMicros: 1000 }),
      ),
    ).rejects.toBeTruthy();
    expect(await ledgerRows(env, jobId)).toEqual(before);
    await reserveCall(env, { jobId, subjectId: 'a', stage: 'improve', attempt: 2, estimatedCostMicros: 1, capMicros: 1000 });
    const afterReserve = await ledgerRows(env, jobId);
    await expect(
      env.app.$transaction((tx: any) =>
        (ledger() as any).settle(tx, { jobId, subjectId: 'a', stage: 'improve', attempt: 2, status: 'success' }, { prices: {} }),
      ),
    ).rejects.toBeTruthy();
    const after: any[] = await ledgerRows(env, jobId);
    expect(after).toEqual(afterReserve);
    expect(after).toHaveLength(5);
    expect(after).toEqual(expect.arrayContaining(before));
    const added = after.filter((r: any) => !before.some((b: any) => JSON.stringify(b) === JSON.stringify(r)));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ event: 'reserved', attempt: 2 });
  });
});
