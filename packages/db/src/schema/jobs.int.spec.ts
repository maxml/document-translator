import { connect, loadDb, migratedDatabase } from '../../test/helpers/database';
import { insertJob, insertJobAt, jobRow, JOB_STATES } from '../../test/helpers/rows';

type Db = Awaited<ReturnType<typeof migratedDatabase>>;
type Pg = Awaited<ReturnType<typeof connect>>;
type Overrides = NonNullable<Parameters<typeof insertJob>[1]>;
type JobId = Awaited<ReturnType<typeof insertJob>>;
type DbClient = ReturnType<ReturnType<typeof loadDb>['createDbClient']>;
type Case = [string, Overrides, Overrides, string[]];

const YOUTUBE: Overrides = {
  upload_content_hash: undefined,
  youtube_video_id: 'dQw4w9WgXcQ',
  youtube_caption_kind: 'manual',
};
const TX_OPTIONS = { timeout: 10000, maxWait: 4000 };
const MINUTE = 60_000;
const codeOf = (p: Promise<unknown>): Promise<string | undefined> =>
  p.then(
    () => 'none',
    (e: unknown) => (e as { code?: string }).code,
  );

describe('jobs schema constraints and deadline narrowing', () => {
  let db: Db;
  let app: Pg;
  let mig: Pg;
  let client: DbClient | undefined;
  let seq = 0;

  const getClient = (): DbClient => (client ??= loadDb().createDbClient({ url: db.appUrl }));
  const narrow = (id: JobId, at: Date) =>
    getClient().$transaction((tx) => loadDb().narrowJobDeadline(tx, id, at), TX_OPTIONS);
  const row = (id: JobId) => jobRow(mig, id);
  const deadlineOf = async (id: JobId) => ((await row(id)).deadline_at as Date).getTime();
  const freshJob = async () => {
    const deadline = new Date(Math.floor((Date.now() + 3600_000) / 1000) * 1000);
    return { id: await insertJob(app, { deadline_at: deadline }), deadline };
  };

  beforeAll(async () => {
    db = await migratedDatabase();
    app = await connect(db.appUrl);
    mig = await connect(db.migratorUrl);
  }, 60000);

  afterAll(async () => {
    await client?.$disconnect();
    await app?.end();
    await mig?.end();
    await db?.drop();
  });

  const cases: Case[] = [
    ['state outside the allowed list', {}, { state: 'bogus' }, ['23514']],
    [
      'both source kinds set',
      YOUTUBE,
      { youtube_video_id: 'dQw4w9WgXcQ', youtube_caption_kind: 'manual' },
      ['23514'],
    ],
    ['neither source kind set', {}, { upload_content_hash: undefined }, ['23514']],
    ['no deadline', {}, { deadline_at: null }, ['23502', '23514']],
    [
      'failed without error code',
      { state: 'failed', error_code: 'x' },
      { state: 'failed', error_code: null },
      ['23514'],
    ],
    [
      'source language without origin',
      { source_language: 'en', source_language_origin: 'user' },
      { source_language: 'en', source_language_origin: null },
      ['23502', '23514'],
    ],
  ];

  test.each<Case>(cases)(
    'rows that describe an impossible job are refused by the database: %s',
    async (_title, baseline, defect, allowed) => {
      const id = await insertJob(app, { ...baseline, idempotency_key: `base-${++seq}` });
      const account = (await row(id)).account_id;
      const count = async () => {
        const res = await mig.query('SELECT count(*) AS n FROM jobs WHERE account_id = $1', [account]);
        return Number(res.rows[0].n);
      };
      const before = await count();
      const bad = { ...defect, account_id: account, idempotency_key: `bad-${seq}` };
      expect(allowed).toContain(await codeOf(insertJob(app, bad)));
      expect(await count()).toBe(before);
    },
  );

  test('every valid state is accepted', async () => {
    for (const state of JOB_STATES) {
      const id = await insertJobAt(mig, state, state === 'failed' ? { error_code: 'x' } : {});
      expect((await row(id)).state).toBe(state);
    }
    for (const source of [{}, YOUTUBE]) {
      const r = await row(await insertJob(mig, source));
      expect([r.upload_content_hash, r.youtube_video_id].filter((v) => v != null)).toHaveLength(1);
    }
  });

  test('an update cannot make a job impossible', async () => {
    const id = await insertJob(app, { state: 'failed', error_code: 'x' });
    const before = await row(id);
    const nullCode = app.query('UPDATE jobs SET error_code = NULL WHERE id = $1', [id]);
    expect(await codeOf(nullCode)).toBe('23514');
    const nullDeadline = app.query('UPDATE jobs SET deadline_at = NULL WHERE id = $1', [id]);
    expect(['23502', '23514']).toContain(await codeOf(nullDeadline));
    expect(await row(id)).toEqual(before);
  });

  test('an earlier moment lowers a job deadline', async () => {
    const { id, deadline } = await freshJob();
    const earlier = new Date(deadline.getTime() - 10 * MINUTE);
    await narrow(id, earlier);
    expect(await deadlineOf(id)).toBe(earlier.getTime());
  });

  test('a later moment leaves it unchanged without an error', async () => {
    const { id, deadline } = await freshJob();
    const d = deadline.getTime();
    await narrow(id, new Date(d + 10 * MINUTE));
    expect(await deadlineOf(id)).toBe(d);
    await narrow(id, new Date(d));
    expect(await deadlineOf(id)).toBe(d);
    const given = [d];
    for (const offset of [-10, 10, -20, 10]) {
      given.push(d + offset * MINUTE);
      await narrow(id, new Date(d + offset * MINUTE));
      expect(await deadlineOf(id)).toBe(Math.min(...given));
    }
  });

  test('it never aborts the callers transaction', async () => {
    const { id, deadline } = await freshJob();
    const later = new Date(deadline.getTime() + 10 * MINUTE);
    const key = String(id);
    await getClient().$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE jobs SET improved_blocks = 7 WHERE id::text = ${key}`;
      await loadDb().narrowJobDeadline(tx, id, later);
      await tx.$executeRaw`UPDATE jobs SET low_confidence_count = 3 WHERE id::text = ${key}`;
    }, TX_OPTIONS);
    const stored = await row(id);
    expect([Number(stored.improved_blocks), Number(stored.low_confidence_count)]).toEqual([7, 3]);
    expect(await deadlineOf(id)).toBe(deadline.getTime());
  });

  test('twenty concurrent narrowings keep the earliest moment', async () => {
    for (let round = 0; round < 4; round++) {
      const { id, deadline } = await freshJob();
      const d = deadline.getTime();
      const moments = Array.from({ length: 20 }, (_, k) => d + (((k * 7) % 20) - 10) * MINUTE);
      await Promise.all(moments.map((m) => narrow(id, new Date(m))));
      expect(await deadlineOf(id)).toBe(Math.min(d, ...moments));
    }
  }, 60000);
});
