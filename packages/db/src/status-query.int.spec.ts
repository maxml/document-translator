import { randomUUID } from 'node:crypto';
import { connect, loadDb, migratedDatabase, setDatabaseTimeZone } from '../test/helpers/database';
import { accountOf, ensureAccount, insertDocument, insertJob, insertUnit } from '../test/helpers/rows';

type Db = Awaited<ReturnType<typeof migratedDatabase>>;
type PgClient = Awaited<ReturnType<typeof connect>>;
type DbClient = ReturnType<Awaited<ReturnType<typeof loadDb>>['createDbClient']>;

let db: Db;
let mig: PgClient;

jest.setTimeout(60_000);

const noop = (): void => undefined;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const open = async (): Promise<DbClient> => (await loadDb()).createDbClient({ url: db.appUrl });
const statusOf = async (client: DbClient, id: string) => (await loadDb()).getJobStatus(client, await accountOf(mig, id), id);
const append = (c: PgClient, id: string, n: number) =>
  c.query('SELECT append_job_event($1::uuid, $2, $3::jsonb)', [id, 'progress', JSON.stringify({ n })]);
const NONE = { state: 'received', errorCode: null, improvedBlocks: 0, lowConfidence: false, lowConfidenceCount: 0, keptStrings: null, flaggedNotSent: null, strings: { asked: 0, answered: 0 } };

async function seed(jobId: string, units: Array<Record<string, unknown>>): Promise<string> {
  const doc = await insertDocument(mig, jobId);
  for (let i = 0; i < units.length; i++) await insertUnit(mig, doc, i + 1, units[i] as Record<string, unknown>);
  return doc;
}

async function zoneOf(client: DbClient): Promise<unknown> {
  const rows = await client.$queryRaw<Array<Record<string, unknown>>>`SHOW TimeZone`;
  expect(rows).toHaveLength(1);
  return Object.values(rows[0] as Record<string, unknown>)[0];
}

describe('job status query and UTC sessions', () => {
  beforeAll(async () => {
    db = await migratedDatabase();
    mig = await connect(db.migratorUrl);
  });
  afterAll(async () => {
    await mig.end();
    await db.drop();
  });

  it('a job without units (a PDF job) reports the strings its engine asked and had answered, counted from the ledger', async () => {
    const id = await insertJob(mig, {});
    const none = await statusOf(await open(), id);
    expect(none?.strings).toEqual({ asked: 0, answered: 0 });
    const event = (subject: string, kind: 'reserved' | 'settled', status: string | null, code: string | null, attempt = 1) =>
      mig.query(
        'INSERT INTO ledger_events (job_id, subject_id, stage, attempt, event, status, error_code) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)',
        [id, subject, 'engine', attempt, kind, status, code],
      );
    for (const subject of ['a', 'b', 'c']) await event(subject, 'reserved', null, null);
    await event('a', 'settled', 'success', null);
    await event('b', 'settled', 'success', 'kept_source');
    // an earlier attempt of the same string that failed, then the redelivery that answered it: one string, counted once
    await event('c', 'settled', 'error', 'engine_unavailable');
    await event('c', 'reserved', null, null, 2);
    const client = await open();
    const status = await statusOf(client, id);
    expect(status?.units).toEqual([]);
    expect(status?.strings).toEqual({ asked: 3, answered: 2 });
    await event('c', 'settled', 'success', null, 2);
    expect((await statusOf(client, id))?.strings).toEqual({ asked: 3, answered: 3 });
    // The stored total of the finished run knows two parts more: one from the memo, one that never reached the bridge.
    await mig.query("SELECT append_job_event($1::uuid, 'output_stored', $2::jsonb)", [id, JSON.stringify({ format: 'pdf', parts_total: 5, parts_answered: 4 })]);
    expect((await statusOf(client, id))?.strings).toEqual({ asked: 5, answered: 4 });
    await client.$disconnect();
  });

  it('a PDF job reports the strings it kept, with their text, to its owner only, and the column refuses a list past its cap', async () => {
    const id = await insertJob(mig, {});
    const doc = await insertDocument(mig, id);
    const kept = { items: [{ text: 'Workers take 10 minutes per job on average.', truncated: false }, { text: 'Mean {v0} delay', truncated: true }], omitted: 2 };
    await mig.query('UPDATE documents SET kept_source = $1::jsonb WHERE id = $2', [JSON.stringify(kept), doc]);
    await mig.query('UPDATE jobs SET low_confidence_count = 4 WHERE id = $1', [id]);
    const client = await open();
    try {
      const status = await statusOf(client, id);
      expect(status?.keptStrings).toEqual(kept);
      expect(status?.lowConfidenceCount).toBe(kept.items.length + kept.omitted);
      // Another account asks for the job: nothing, the text included.
      expect(await (await loadDb()).getJobStatus(client, randomUUID(), id)).toBeNull();
    } finally {
      await client.$disconnect();
    }
    const tooMany = { items: Array.from({ length: 101 }, (_, i) => ({ text: `kept ${i}`, truncated: false })), omitted: 0 };
    await expect(mig.query('UPDATE documents SET kept_source = $1::jsonb WHERE id = $2', [JSON.stringify(tooMany), doc])).rejects.toThrow(/documents_kept_source_check/);
    await expect(mig.query('UPDATE documents SET kept_source = $1::jsonb WHERE id = $2', [JSON.stringify({ items: [], omitted: -1 }), doc])).rejects.toThrow(/documents_kept_source_check/);
  });

  it('a PDF job reports how many flagged strings the model never saw, as the run stored them with its output', async () => {
    const id = await insertJob(mig, {});
    await insertDocument(mig, id);
    const client = await open();
    try {
      expect((await statusOf(client, id))?.flaggedNotSent).toBeNull();
      // An output stored before the count existed has none.
      await mig.query("SELECT append_job_event($1::uuid, 'output_stored', $2::jsonb)", [id, JSON.stringify({ format: 'pdf', parts_total: 5, parts_answered: 4 })]);
      expect((await statusOf(client, id))?.flaggedNotSent).toBeNull();
      const payload = { format: 'pdf', parts_total: 132, parts_answered: 90, flagged_not_sent: 39, flagged_not_sent_reasons: { slots_busy: 38, run_budget: 1 } };
      await mig.query("SELECT append_job_event($1::uuid, 'output_stored', $2::jsonb)", [id, JSON.stringify(payload)]);
      expect((await statusOf(client, id))?.flaggedNotSent).toEqual({ count: 39, reasons: { slots_busy: 38, run_budget: 1 } });
      // A stored count whose reasons do not add up is refused, never shown half-read.
      await mig.query("SELECT append_job_event($1::uuid, 'output_stored', $2::jsonb)", [id, JSON.stringify({ ...payload, flagged_not_sent: 40 })]);
      await expect(statusOf(client, id)).rejects.toThrow(/unexpected flagged not sent/);
    } finally {
      await client.$disconnect();
    }
  });

  it('status after a restart equals what was written', async () => {
    const id = await insertJob(mig, {});
    await mig.query('UPDATE jobs SET improved_blocks = 4, low_confidence = true, low_confidence_count = 3 WHERE id = $1', [id]);
    const doc = await seed(id, [
      { state: 'pending', failure_count: 0, delivery_count: 0 },
      { state: 'running', failure_count: 1, delivery_count: 2 },
      { state: 'done', failure_count: 0, delivery_count: 1, text_source: 'engine' },
      { state: 'done', failure_count: 0, delivery_count: 1, text_source: 'memo' },
      { state: 'dead', failure_count: 3, delivery_count: 5, dead_reason: 'delivery_limit', text_source: 'shared_call' },
    ]);
    const app = await connect(db.appUrl);
    const doomed = await connect(db.appUrl);
    app.on('error', noop);
    doomed.on('error', noop);
    await append(app, id, 1);
    await append(app, id, 2);
    await app.query('SELECT transition_job($1::uuid, $2, NULL)', [id, 'checking']);
    await doomed.query('BEGIN');
    await insertUnit(doomed, doc, 99, { state: 'pending' });
    const killed = await mig.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app' AND datname = current_database() AND pid <> pg_backend_pid()",
    );
    expect(killed.rowCount).toBeGreaterThanOrEqual(2);
    let live = 1;
    for (let i = 0; i < 50 && live > 0; i++) {
      const r = await mig.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = 'app' AND datname = current_database()");
      live = r.rows[0].n;
      if (live > 0) await sleep(100);
    }
    expect(live).toBe(0);
    const count = await mig.query('SELECT count(*)::int AS n FROM units WHERE document_id = $1', [doc]);
    expect(count.rows[0].n).toBe(5);
    const third = await mig.query('SELECT kind FROM job_events WHERE job_id = $1 ORDER BY seq OFFSET 2 LIMIT 1', [id]);
    expect(third.rows).toHaveLength(1);
    const expected = {
      state: 'checking', errorCode: null,
      improvedBlocks: 4, lowConfidence: true, lowConfidenceCount: 3, keptStrings: null, flaggedNotSent: null, strings: { asked: 0, answered: 0 },
      units: [
        { state: 'dead', count: 1, failureCount: 3, deliveryCount: 5, deadReasons: ['delivery_limit'], textSources: ['shared_call'] },
        { state: 'done', count: 2, failureCount: 0, deliveryCount: 2, deadReasons: [], textSources: ['engine', 'memo'] },
        { state: 'pending', count: 1, failureCount: 0, deliveryCount: 0, deadReasons: [], textSources: [] },
        { state: 'running', count: 1, failureCount: 1, deliveryCount: 2, deadReasons: [], textSources: [] },
      ],
      lastEvent: { seq: 3, kind: third.rows[0].kind as string, state: 'checking' },
    };
    for (let round = 0; round < 2; round++) {
      const client = await open();
      try {
        expect(await statusOf(client, id)).toEqual(expected);
      } finally {
        await client.$disconnect();
      }
    }
  });

  it('a job with no units and no events has an empty status', async () => {
    const id = await insertJob(mig, {});
    const client = await open();
    try {
      expect(await statusOf(client, id)).toEqual({ ...NONE, units: [], lastEvent: null });
    } finally {
      await client.$disconnect();
    }
  });

  it('the status of another job is not mixed in', async () => {
    const a = await insertJob(mig, {});
    const b = await insertJob(mig, {});
    await seed(a, [
      { state: 'pending', failure_count: 0, delivery_count: 0 },
      { state: 'done', failure_count: 1, delivery_count: 1, text_source: 'engine' },
    ]);
    await seed(b, [
      { state: 'running', failure_count: 2, delivery_count: 3 },
      { state: 'running', failure_count: 1, delivery_count: 1 },
      { state: 'done', failure_count: 0, delivery_count: 4, text_source: 'memo' },
    ]);
    await append(mig, a, 1);
    await append(mig, a, 2);
    await append(mig, b, 7);
    const client = await open();
    try {
      expect(await statusOf(client, a)).toEqual({
        ...NONE,
        units: [
          { state: 'done', count: 1, failureCount: 1, deliveryCount: 1, deadReasons: [], textSources: ['engine'] },
          { state: 'pending', count: 1, failureCount: 0, deliveryCount: 0, deadReasons: [], textSources: [] },
        ],
        lastEvent: { seq: 2, kind: 'progress', state: null },
      });
      expect(await statusOf(client, b)).toEqual({
        ...NONE,
        units: [
          { state: 'done', count: 1, failureCount: 0, deliveryCount: 4, deadReasons: [], textSources: ['memo'] },
          { state: 'running', count: 2, failureCount: 3, deliveryCount: 4, deadReasons: [], textSources: [] },
        ],
        lastEvent: { seq: 1, kind: 'progress', state: null },
      });
    } finally {
      await client.$disconnect();
    }
  });

  it('every connection of the client runs in UTC', async () => {
    await setDatabaseTimeZone(db, 'America/Los_Angeles');
    const client = await open();
    try {
      expect(await zoneOf(client)).toBe('UTC');
      const all = await Promise.all(Array.from({ length: 12 }, () => zoneOf(client)));
      expect(all).toEqual(Array(12).fill('UTC'));
    } finally {
      await client.$disconnect();
    }
  });

  it('a deadline written under UTC and read after the default zone changed is the same instant', async () => {
    const D = new Date('2031-03-09T10:30:15.123Z');
    await setDatabaseTimeZone(db, 'UTC');
    const first = await open();
    let id = '';
    try {
      const created = await first.job.create({
        data: {
          accountId: await ensureAccount(mig, randomUUID()), idempotencyKey: `k-${randomUUID()}`, uploadContentHash: `h-${randomUUID()}`,
          state: 'received', sourceLanguage: 'en', sourceLanguageOrigin: 'user', targetLanguage: 'uk', deadlineAt: D,
        },
      });
      id = created.id;
    } finally {
      await first.$disconnect();
    }
    for (const zone of ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Chatham', 'Pacific/Kiritimati']) {
      await setDatabaseTimeZone(db, zone);
      const client = await open();
      try {
        const job = await client.job.findUniqueOrThrow({ where: { id } });
        expect(job.deadlineAt?.getTime()).toBe(D.getTime());
        const rows = await client.$queryRaw<Array<{ t: string }>>`SELECT to_char(deadline_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS t FROM jobs WHERE id = ${id}::uuid`;
        expect(rows).toEqual([{ t: '2031-03-09T10:30:15.123Z' }]);
      } finally {
        await client.$disconnect();
      }
    }
  });
});
