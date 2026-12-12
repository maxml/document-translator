import { randomUUID } from 'node:crypto';
import { seedPlan } from '../../../../packages/plans/testing';
import { startJobsFixture, type Account, type JobsFixture } from './test-helpers';

const README = [
  '# tiny-queue',
  '',
  'A small, dependency-free job queue for Node.js services.',
  '',
  '## Install',
  '',
  '```bash',
  'npm install tiny-queue',
  '```',
  '',
  '## Usage',
  '',
  'Create a queue, add a job and read it back:',
  '',
  '```js',
  "const { Queue } = require('tiny-queue');",
  "const queue = new Queue({ concurrency: 2 });",
  "queue.add('send-email', { to: 'user@example.com' });",
  '```',
  '',
  '| Option | Default | Meaning |',
  '| --- | --- | --- |',
  '| `concurrency` | 1 | Jobs run at the same time |',
  '| `retries` | 3 | Attempts before a job is dead |',
  '',
  'See the [full guide](https://example.com/tiny-queue/guide) for more.',
  '',
  '> Jobs are kept in memory. Restarting the process loses them.',
  '',
  '## License',
  '',
  'MIT',
  '',
].join('\n');

const TRANSLATED = README.replace('A small, dependency-free job queue', String.fromCodePoint(0x43c, 0x430, 0x43b, 0x430, 0x20, 0x447, 0x435, 0x440, 0x433, 0x430));

describe('the REST API for jobs, started as it ships, against a real database', () => {
  let s: JobsFixture;
  let alice!: Account;
  let bob!: Account;

  beforeAll(async () => {
    s = await startJobsFixture();
    alice = await s.register();
    bob = await s.register();
  });
  afterAll(() => s.stop());

  async function newJob(account: Account, key?: string): Promise<{ uploadId: string; jobId: string; res: Awaited<ReturnType<JobsFixture['create']>> }> {
    const up = await s.upload(account.cookie, 'README.md', README);
    expect(up.status).toBe(201);
    const res = await s.create(account.cookie, up.json.upload_id, key);
    return { uploadId: up.json.upload_id, jobId: res.json?.id, res };
  }

  test('a real Markdown README goes through upload, create, status and download', async () => {
    const up = await s.upload(alice.cookie, 'README.md', README);
    expect(up.status).toBe(201);
    const stored = s.intake.uploads.get(up.json.upload_id);
    expect(stored?.bytes.toString('utf8')).toBe(README);
    expect(stored?.name).toBe('README.md');

    const created = await s.create(alice.cookie, up.json.upload_id, randomUUID(), { sourceLanguage: '' });
    expect(created.status).toBe(202);
    const jobId = created.json.id as string;
    expect(created.headers.get('location')).toBe(`/jobs/${jobId}`);
    // an empty source language reaches intake as absent
    expect('sourceLanguage' in s.intake.requests.at(-1)!.request).toBe(false);

    const before = await s.http('GET', `/jobs/${jobId}`, { cookie: alice.cookie });
    expect(before.status).toBe(200);
    expect(before.json).toMatchObject({ id: jobId, state: 'received', percent: null, improved_blocks: 0, low_confidence: false, error_code: null });
    expect(before.json.links.improvements).toBe(`/jobs/${jobId}/improvements`);

    const early = await s.http('GET', `/jobs/${jobId}/output`, { cookie: alice.cookie });
    expect(early.status).toBe(409);
    expect(early.json.code).toBe('output_not_ready');

    await s.intake.finish(jobId, Buffer.from(TRANSLATED, 'utf8'), 'README.uk.md');
    const after = await s.http('GET', `/jobs/${jobId}`, { cookie: alice.cookie });
    expect(after.json.state).toBe('succeeded');

    const out = await s.http('GET', `/jobs/${jobId}/output`, { cookie: alice.cookie });
    expect(out.status).toBe(200);
    expect(out.bytes.toString('utf8')).toBe(TRANSLATED);
    expect(out.headers.get('content-type')).toContain('text/markdown');
    expect(out.headers.get('content-disposition')).toBe('attachment; filename="README.uk.md"; filename*=UTF-8\'\'README.uk.md');
  });

  test('the listing and the cancel act for the caller only', async () => {
    const mine = await newJob(alice);
    const list = await s.http('GET', '/jobs?limit=5', { cookie: alice.cookie });
    expect(list.status).toBe(200);
    expect(list.json.items.map((i: { id: string }) => i.id)).toContain(mine.jobId);
    const bobList = await s.http('GET', '/jobs', { cookie: bob.cookie });
    expect(bobList.json.items.map((i: { id: string }) => i.id)).not.toContain(mine.jobId);
    expect((await s.http('GET', '/jobs?limit=500', { cookie: alice.cookie })).json.code).toBe('invalid_input');
    expect((await s.http('DELETE', `/jobs/${mine.jobId}`, { cookie: alice.cookie })).status).toBe(200);
    expect(s.intake.cancelled).toContain(mine.jobId);
  });

  test('two identical creates call submit once and return the same response', async () => {
    const up = await s.upload(bob.cookie, 'README.md', README);
    const key = randomUUID();
    const before = s.intake.calls.submit;
    const first = await s.create(bob.cookie, up.json.upload_id, key);
    const second = await s.create(bob.cookie, up.json.upload_id, key);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.json).toEqual(first.json);
    expect(second.headers.get('location')).toBe(first.headers.get('location'));
    expect(s.intake.calls.submit - before).toBe(1);
    // the same key with another body is refused, not replayed
    const other = await s.create(bob.cookie, up.json.upload_id, key, { targetLanguage: 'de' });
    expect(other.status).toBe(422);
    expect(other.json.code).toBe('idempotency_key_reused');
  });

  test('a create without the Idempotency-Key header names the header and creates nothing', async () => {
    const up = await s.upload(bob.cookie, 'README.md', README);
    const before = s.intake.calls.submit;
    const res = await s.create(bob.cookie, up.json.upload_id, '');
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    expect(res.json.code).toBe('idempotency_key_required');
    expect(res.json.detail).toContain('idempotency key');
    expect(res.json.next_step).toContain('Idempotency-Key');
    expect(s.intake.calls.submit).toBe(before);
  });

  test('another account gets 404 on every job route and the owner still sees the job', async () => {
    const owner = await s.register();
    const mine = await newJob(owner);
    for (const [method, path] of [
      ['GET', `/jobs/${mine.jobId}`],
      ['GET', `/jobs/${mine.jobId}/output`],
      ['DELETE', `/jobs/${mine.jobId}`],
    ]) {
      const res = await s.http(method, path, { cookie: bob.cookie });
      expect([method, path, res.status]).toEqual([method, path, 404]);
      expect(res.json.code).toBe('job_not_found');
    }
    expect((await s.http('GET', `/jobs/${mine.jobId}`, { cookie: owner.cookie })).status).toBe(200);
    expect((await s.http('GET', `/jobs/${randomUUID()}`, { cookie: owner.cookie })).status).toBe(404);
    expect((await s.http('GET', '/jobs/not-an-id', { cookie: owner.cookie })).status).toBe(404);
  });

  test('another account cannot create a job from an upload that is not its own', async () => {
    const up = await s.upload(alice.cookie, 'README.md', README);
    const res = await s.create(bob.cookie, up.json.upload_id);
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('invalid_input');
  });

  test('without a session every route answers 401 as a problem', async () => {
    for (const [method, path] of [['GET', '/jobs'], ['POST', '/jobs'], ['POST', '/uploads'], ['GET', `/jobs/${randomUUID()}`], ['GET', `/jobs/${randomUUID()}/output`]]) {
      const res = await s.http(method, path);
      expect([path, res.status]).toEqual([path, 401]);
      expect(res.headers.get('content-type')).toContain('application/problem+json');
      expect(res.json.code).toBe('unauthenticated');
    }
  });

  test('a rendition no one claims is refused by code', async () => {
    const erin = await s.register();
    const mine = await newJob(erin);
    await s.intake.finish(mine.jobId, Buffer.from(TRANSLATED), 'x.md');
    const res = await s.http('GET', `/jobs/${mine.jobId}/output?as=pdf`, { cookie: erin.cookie });
    expect(res.status).toBe(422);
    expect(res.json.code).toBe('unsupported_rendition');
    expect(res.json.detail).toContain('pdf');
  });

  test('a hostile stored name cannot break the download header', async () => {
    const frank = await s.register();
    const mine = await newJob(frank);
    await s.intake.finish(mine.jobId, Buffer.from('x'), '../../etc/pa"ss\r\nX-Evil: 1' + String.fromCodePoint(0x44f) + '.md');
    const res = await s.http('GET', `/jobs/${mine.jobId}/output`, { cookie: frank.cookie });
    expect(res.status).toBe(200);
    const header = res.headers.get('content-disposition')!;
    expect(header).not.toMatch(/[\r\n]/);
    expect(header).not.toContain('..');
    expect(res.headers.get('x-evil')).toBeNull();
  });

  test('a third job of an account on the free plan with two in flight is refused with translations_at_once_limit', async () => {
    const carol = await s.register();
    await newJob(carol);
    await newJob(carol);
    const up = await s.upload(carol.cookie, 'README.md', README);
    const before = s.intake.calls.submit;
    const res = await s.create(carol.cookie, up.json.upload_id);
    expect(s.intake.calls.submit - before).toBe(1);
    expect(res.status).toBe(429);
    expect(res.json.code).toBe('translations_at_once_limit');
    expect(res.json.detail).toContain('2');
    const { rows } = await s.fixture.admin.query('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [carol.accountId]);
    expect(rows[0].n).toBe(2);
  });

  test('an upload over the ceiling is refused before the body reaches intake, with the body unread', async () => {
    const saved = process.env.UPLOAD_MAX_BYTES;
    process.env.UPLOAD_MAX_BYTES = '1000';
    try {
      const before = s.intake.calls.receiveUpload;
      const res = await s.upload(alice.cookie, 'big.md', 'x'.repeat(50_000));
      expect(res.status).toBe(413);
      expect(res.json.code).toBe('upload_too_large');
      expect(s.intake.calls.receiveUpload).toBe(before);
    } finally {
      if (saved === undefined) delete process.env.UPLOAD_MAX_BYTES; else process.env.UPLOAD_MAX_BYTES = saved;
    }
  });

  test('a request with no file part is refused as upload_missing', async () => {
    const res = await s.http('POST', '/uploads', { cookie: alice.cookie, body: new FormData() });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe('upload_missing');
  });

  test('a second plan limit table row is read by the plans package (sanity for the fixture)', async () => {
    await seedPlan(s.fixture.admin, 'tiny', { maxTranslationsAtOnce: 1 });
    expect((await s.fixture.plans.limitsFor(alice.accountId)).plan).toBe('free');
  });
});
