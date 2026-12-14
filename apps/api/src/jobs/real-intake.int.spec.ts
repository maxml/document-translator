import { createHash, randomUUID } from 'node:crypto';
import { EngineError } from '../../../../packages/engine/src/errors';
import { README, startRealFixture, type RealFixture } from './test/real-fixture';

// The routes of the API on top of the REAL intake package: the file goes through the release gate, the job row,
// the document and the first queue item are written by the intake itself. Nothing here is a test double.
describe('the create route over the real intake package', () => {
  let s: RealFixture;

  beforeAll(async () => {
    s = await startRealFixture();
  });
  afterAll(() => s?.stop());

  const get = (path: string) => fetch(`${s.base}${path}`, { headers: { cookie: `dt_user_session=${s.cookie}` } });

  test('a README becomes a job row, a document and a queue item, and its status reads back with its languages', async () => {
    const key = randomUUID();
    const res = await s.post({ name: 'README.md', content: README }, key, { targetLanguage: 'uk', sourceLanguage: 'en' });
    expect(res.status).toBe(202);
    const jobId = res.json.id as string;
    expect(res.headers.get('location')).toBe(`/jobs/${jobId}`);

    const { rows: jobs } = await s.env.admin.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ account_id: s.accountId, idempotency_key: key, state: 'queued', target_language: 'uk', source_language: 'en', source_language_origin: 'user' });
    const { rows: docs } = await s.env.admin.query('SELECT count(*)::int AS n FROM documents WHERE job_id = $1', [jobId]);
    expect(docs[0].n).toBe(1);
    const { rows: items } = await s.env.admin.query("SELECT name FROM pgboss.job WHERE name = 'prepare' AND singleton_key = $1", [jobId]);
    expect(items).toHaveLength(1);

    const status = await get(`/jobs/${jobId}`);
    expect(status.status).toBe(200);
    // what the row holds is what the client reads: the language and who named it
    expect(await status.json()).toMatchObject({ id: jobId, state: 'queued', source_language: 'en', source_language_origin: 'user' });
  });

  test('a request without a source language is refused as source_language_required and creates nothing', async () => {
    for (const fields of [{ targetLanguage: 'de' }, { targetLanguage: 'de', sourceLanguage: '' }]) {
      const before = { counts: await s.counts(), files: await s.storedFiles() };
      const res = await s.post({ name: 'README.md', content: README }, randomUUID(), fields);
      expect([res.status, res.json.code]).toEqual([400, 'source_language_required']);
      expect({ counts: await s.counts(), files: await s.storedFiles() }).toEqual(before);
    }
  });

  test('a retry with the same key and the same file answers the same job and makes no second row, file or queue item', async () => {
    const key = randomUUID();
    const first = await s.post({ name: 'README.md', content: README + 'retry\n' }, key, { targetLanguage: 'de', sourceLanguage: 'en' });
    const afterFirst = { counts: await s.counts(), files: (await s.storedFiles()).length };
    const second = await s.post({ name: 'README.md', content: README + 'retry\n' }, key, { targetLanguage: 'de', sourceLanguage: 'en' });
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.json).toEqual(first.json);
    expect({ counts: await s.counts(), files: (await s.storedFiles()).length }).toEqual(afterFirst);
  });

  test('a replay of a job that has moved on answers the state the job has now, the one the status route reads', async () => {
    const key = randomUUID();
    const body = { name: 'README.md', content: README + 'moved on\n' };
    const fields = { targetLanguage: 'de', sourceLanguage: 'en' };
    const first = await s.post(body, key, fields);
    expect(first.json.state).toBe('queued');
    for (const to of ['running', 'succeeded']) {
      await s.env.admin.query('SELECT public.transition_job($1::uuid, $2::text, NULL::text)', [first.json.id, to]);
    }
    const replay = await s.post(body, key, fields);
    expect(replay.status).toBe(202);
    expect(replay.json.id).toBe(first.json.id);
    const status = await (await get(`/jobs/${first.json.id}`)).json();
    expect(status.state).toBe('succeeded');
    expect(replay.json.state).toBe(status.state);
  });

  test('the same key with another file of the same length is refused as idempotency_conflict and stores nothing', async () => {
    const key = randomUUID();
    const first = await s.post({ name: 'README.md', content: '# Cats\n' }, key, { targetLanguage: 'uk', sourceLanguage: 'en' });
    expect(first.status).toBe(202);
    const before = { counts: await s.counts(), files: await s.storedFiles() };
    const second = await s.post({ name: 'README.md', content: '# Dogs\n' }, key, { targetLanguage: 'uk', sourceLanguage: 'en' });
    expect([second.status, second.json.code]).toEqual([409, 'idempotency_conflict']);
    expect(second.json.id).toBeUndefined();
    expect({ counts: await s.counts(), files: await s.storedFiles() }).toEqual(before);
    // the first job still belongs to the first file
    const { rows } = await s.env.admin.query('SELECT upload_content_hash FROM jobs WHERE id = $1', [first.json.id]);
    expect(rows[0].upload_content_hash).toBe(createHash('sha256').update('# Cats\n').digest('hex'));
  });

  test.each([
    ['an unknown target language', { name: 'README.md', content: README }, { targetLanguage: 'xx', sourceLanguage: 'en' }, 422, 'unsupported_language'],
    ['the same source and target language', { name: 'README.md', content: README }, { targetLanguage: 'uk', sourceLanguage: 'uk' }, 422, 'same_language'],
    ['an empty file', { name: 'README.md', content: '' }, { targetLanguage: 'uk', sourceLanguage: 'en' }, 400, 'empty_file'],
    ['a file of a type no one reads', { name: 'notes.docx', content: 'PK' }, { targetLanguage: 'uk', sourceLanguage: 'en' }, 415, 'unsupported_type'],
    ['binary bytes in a text file', { name: 'README.md', content: `abc${String.fromCharCode(0)}def` }, { targetLanguage: 'uk', sourceLanguage: 'en' }, 422, 'binary_in_text'],
  ])('%s is refused with its own code and creates nothing', async (_name, file, fields, status, code) => {
    const before = { counts: await s.counts(), files: await s.storedFiles() };
    const res = await s.post(file, randomUUID(), fields);
    expect([res.status, res.json.code]).toEqual([status, code]);
    expect(res.json.message).toEqual(expect.any(String));
    expect(res.json.next_step).toEqual(expect.any(String));
    expect({ counts: await s.counts(), files: await s.storedFiles() }).toEqual(before);
  });

  test('a blocked account is refused as account_blocked', async () => {
    await s.env.admin.query('UPDATE accounts SET blocked_at = now() WHERE id = $1', [s.accountId]);
    try {
      const res = await s.post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk', sourceLanguage: 'en' });
      // the session guard may refuse a blocked account before the intake does; either way it is a refusal by code
      expect([401, 403]).toContain(res.status);
      expect(['account_blocked', 'unauthenticated']).toContain(res.json.code);
    } finally {
      await s.env.admin.query('UPDATE accounts SET blocked_at = NULL WHERE id = $1', [s.accountId]);
    }
  });

  test('the free plan refuses a third job in flight with translations_at_once_limit naming the limit', async () => {
    await s.env.admin.query("UPDATE accounts SET plan_name = 'free' WHERE id = $1", [s.accountId]);
    const { rows } = await s.env.admin.query("SELECT count(*)::int AS n FROM jobs WHERE account_id = $1 AND state IN ('received','checking','queued','running')", [s.accountId]);
    for (let i = rows[0].n; i < 2; i += 1) {
      expect((await s.post({ name: 'README.md', content: README + `free ${i}\n` }, randomUUID(), { targetLanguage: 'uk', sourceLanguage: 'en' })).status).toBe(202);
    }
    const before = { counts: await s.counts(), files: await s.storedFiles() };
    const res = await s.post({ name: 'README.md', content: README + 'one more\n' }, randomUUID(), { targetLanguage: 'uk', sourceLanguage: 'en' });
    expect(res.status).toBe(429);
    expect(res.json.code).toBe('translations_at_once_limit');
    expect(res.json.detail).toContain('2');
    expect({ counts: await s.counts(), files: await s.storedFiles() }).toEqual(before);
  });
});

describe('operational refusals of the real dependencies keep their catalogue status and code', () => {
  test('an engine that refuses connections is a 503 engine_unavailable and creates nothing', async () => {
    const s = await startRealFixture({
      languages: async () => {
        throw new EngineError('engine_unavailable', 'connect ECONNREFUSED 10.1.2.3:5000');
      },
    });
    try {
      const res = await s.post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk', sourceLanguage: 'en' });
      expect([res.status, res.json.code]).toEqual([503, 'engine_unavailable']);
      expect(JSON.stringify(res.json)).not.toContain('10.1.2.3');
      expect(await s.counts()).toEqual({ jobs: 0, uploads: 0, documents: 0, queue: 0 });
    } finally {
      await s.stop();
    }
  });

  test('a volume under its free-space floor is a 507 storage_full and creates nothing', async () => {
    const s = await startRealFixture({
      storeOptions: { freeSpaceFloorBytes: 1, volumeSpace: async () => ({ freeBytes: 0, totalBytes: 1e9 }) },
    });
    try {
      const res = await s.post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk', sourceLanguage: 'en' });
      expect([res.status, res.json.code]).toEqual([507, 'storage_full']);
      expect(await s.counts()).toEqual({ jobs: 0, uploads: 0, documents: 0, queue: 0 });
      expect(await s.storedFiles()).toEqual([]);
    } finally {
      await s.stop();
    }
  });
});
