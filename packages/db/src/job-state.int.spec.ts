import { migratedDatabase, connect, loadDb, TestDb } from './../test/helpers/database';
import { JOB_STATES, TERMINAL_STATES, JobState, insertJobAt, jobRow, eventRows } from './../test/helpers/rows';

type PgClient = Awaited<ReturnType<typeof connect>>;

const LIVE: JobState[] = ['received', 'checking', 'queued', 'running'];
const MUST_PERFORM = new Set<string>([
  'received>checking',
  'checking>queued',
  'queued>running',
  'running>succeeded',
  ...LIVE.flatMap((s) => [`${s}>failed`, `${s}>cancelled`]),
]);
const PAIRS = JOB_STATES.flatMap((from) => JOB_STATES.map((to) => [from, to] as [JobState, JobState]));

describe('job state machine (real PostgreSQL)', () => {
  let db: TestDb;
  let mig: PgClient;
  let app: PgClient;

  beforeAll(async () => {
    db = await migratedDatabase();
    mig = await connect(db.migratorUrl);
    app = await connect(db.appUrl);
  }, 120000);

  afterAll(async () => {
    await app?.end();
    await mig?.end();
    await db?.drop();
  });

  const call = (c: PgClient, id: string, to: string, code: string | null) =>
    c.query('SELECT transition_job($1, $2, $3)', [id, to, code]);

  test.each(PAIRS)('%s -> %s', async (from, to) => {
    const id = await insertJobAt(mig, from);
    const beforeRows = await eventRows(mig, id);
    const seen = new Set(beforeRows.map((e) => e.id));
    const errBefore = (await jobRow(mig, id)).error_code;
    const code = to === 'failed' ? 'test_failure' : null;
    let threw = false;
    let inTx: { job: Awaited<ReturnType<typeof jobRow>>; events: Awaited<ReturnType<typeof eventRows>> } | undefined;
    await app.query('BEGIN');
    try {
      await call(app, id, to, code);
    } catch {
      threw = true;
    }
    try {
      if (!threw) inTx = { job: await jobRow(app, id), events: await eventRows(app, id) };
    } finally {
      await app.query(threw ? 'ROLLBACK' : 'COMMIT');
    }
    const afterRows = await eventRows(mig, id);
    const job = await jobRow(mig, id);
    const delta = afterRows.length - beforeRows.length;
    expect([0, 1]).toContain(delta);
    const performed = delta === 1;
    const added = afterRows.filter((e) => !seen.has(e.id));
    if (inTx) {
      const inAdded = inTx.events.filter((e) => !seen.has(e.id));
      expect(inAdded.length).toBe(delta);
      if (performed) {
        expect(inTx.job.state).toBe(to);
        expect(inAdded[0].state).toBe(to);
        if (to === 'failed') expect(inTx.job.error_code).not.toBeNull();
      }
    }
    if (performed) {
      expect(job.state).toBe(to);
      expect(added).toHaveLength(1);
      expect(added[0].state).toBe(to);
      if (to === 'failed') expect(job.error_code).toBe('test_failure');
    } else {
      expect(job.state).toBe(from);
      expect(job.error_code).toBe(errBefore);
    }
    if (MUST_PERFORM.has(`${from}>${to}`)) expect(performed).toBe(true);
    if (TERMINAL_STATES.includes(from)) expect(performed).toBe(false);
    expect(loadDb().JOB_TRANSITIONS[from].includes(to)).toBe(performed);
  });

  test('JOB_TRANSITIONS has one key per state and only known targets', () => {
    const table = loadDb().JOB_TRANSITIONS;
    expect(Object.keys(table).sort()).toEqual([...JOB_STATES].sort());
    for (const targets of Object.values(table)) {
      for (const t of targets as readonly string[]) {
        expect(JOB_STATES as readonly string[]).toContain(t);
      }
    }
  });

  test('a move is atomic with its event', async () => {
    const id = await insertJobAt(mig, 'received');
    await app.query('BEGIN');
    try {
      await call(app, id, 'checking', null);
      expect(await eventRows(app, id)).toHaveLength(1);
    } finally {
      await app.query('ROLLBACK');
    }
    expect((await jobRow(mig, id)).state).toBe('received');
    expect(await eventRows(mig, id)).toHaveLength(0);
  });

  test('a plain update of the state as app is refused', async () => {
    const id = await insertJobAt(mig, 'received');
    await expect(app.query(`UPDATE jobs SET state = 'succeeded' WHERE id = $1`, [id])).rejects.toMatchObject({
      code: '42501',
    });
    expect((await jobRow(mig, id)).state).toBe('received');
    expect(await eventRows(mig, id)).toHaveLength(0);
    const res = await app.query(`UPDATE jobs SET deadline_at = deadline_at + interval '1 minute' WHERE id = $1`, [id]);
    expect(res.rowCount).toBe(1);
  });

  test('the function is SECURITY DEFINER with a fixed search path and an owner that is not app', async () => {
    const res = await mig.query(
      `SELECT p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) AS owner
         FROM pg_proc p WHERE p.proname = 'transition_job'`,
    );
    expect(res.rows).toHaveLength(1);
    const row = res.rows[0];
    expect(row.prosecdef).toBe(true);
    expect((row.proconfig as string[] | null) ?? []).toEqual(
      expect.arrayContaining([expect.stringMatching(/^search_path=/)]),
    );
    expect(row.owner).not.toBe('app');
    const priv = await mig.query(`SELECT has_column_privilege($1, 'jobs', 'state', 'UPDATE') AS ok`, [row.owner]);
    expect(priv.rows[0].ok).toBe(true);
  });

  test('temporary tables created by app do not redirect the function', async () => {
    const tmp = await connect(db.appUrl);
    try {
      await tmp.query('CREATE TEMP TABLE jobs (id uuid, state text, error_code text, deadline_at timestamptz)');
      await tmp.query('CREATE TEMP TABLE job_events (job_id uuid, seq int, kind text, state text, payload jsonb)');
      const id = await insertJobAt(mig, 'received');
      await call(tmp, id, 'checking', null);
      expect((await jobRow(mig, id)).state).toBe('checking');
      expect(await eventRows(mig, id)).toHaveLength(1);
      const tj = await tmp.query('SELECT count(*)::int AS n FROM pg_temp.jobs');
      const te = await tmp.query('SELECT count(*)::int AS n FROM pg_temp.job_events');
      expect(tj.rows[0].n).toBe(0);
      expect(te.rows[0].n).toBe(0);
    } finally {
      await tmp.end();
    }
  });

  test('moving to failed without an error code is refused and appends nothing', async () => {
    for (const state of LIVE) {
      const id = await insertJobAt(mig, state);
      await call(app, id, 'failed', null).catch(() => undefined);
      const job = await jobRow(mig, id);
      expect(job.state).toBe(state);
      expect(await eventRows(mig, id)).toHaveLength(0);
    }
  });

  test('two writers racing to end one job: exactly one wins', async () => {
    for (let i = 0; i < 10; i++) {
      const id = await insertJobAt(mig, 'received');
      const a = await connect(db.appUrl);
      const b = await connect(db.appUrl);
      try {
        await Promise.allSettled([call(a, id, 'failed', 'test_failure'), call(b, id, 'cancelled', null)]);
      } finally {
        await a.end();
        await b.end();
      }
      const events = await eventRows(mig, id);
      const job = await jobRow(mig, id);
      expect(events).toHaveLength(1);
      expect(['failed', 'cancelled']).toContain(job.state);
      expect(job.state).toBe(events[0].state);
      expect(job.error_code).toBe(job.state === 'failed' ? 'test_failure' : null);
    }
  });
});
