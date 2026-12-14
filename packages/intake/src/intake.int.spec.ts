import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Client } from 'pg';
import { fromRows } from '../../document-model/src';
import { createDbClient } from '../../db/src';
import { readDocument } from '../../formats/src';
import { createPlans } from '../../plans/src';
import { createFileStore, newStorageKey, storageKey } from '../../storage/src';
import { makeRoot, removeRoots, roomyOptions, walkFiles } from '../../storage/testing';
import { ensureAccount } from '../../db/test/helpers/rows';
import { setupQueueEnv, teardownQueueEnv } from '../../queue/test/queue-helpers';
import type { QueueEnv } from '../../queue/test/queue-helpers';
import { releaseFile } from './release/gate';
import { createIntake } from './index';
import type { Intake } from './index';

const README = `---
title: Tidy Tray
---

# Tidy Tray

Tidy Tray is a small command line tool that sorts the files in a download folder by type and date.

## Install

\`\`\`sh
npm install --global tidy-tray
\`\`\`

## Usage

Run \`tidy-tray sort ~/Downloads\` and the files move into folders named after their type.

- Use \`--dry-run\` to see what would move without moving anything.
- Use \`--by date\` to group files by month instead.
- See the [configuration guide](https://example.test/docs/config) for every option.

> Note: the tool never deletes a file. A name clash adds a number to the new name.

| Option | Meaning |
| ------ | ------- |
| \`--dry-run\` | Show the plan only |
| \`--by\` | Group by type or date |

## License

MIT. Contributions are welcome; please open an issue first.
`;

const LANGUAGES = async () => [
  { code: 'en', name: 'English', targets: ['uk', 'de'] },
  { code: 'uk', name: 'Ukrainian', targets: ['en'] },
];

let env: QueueEnv;
let root: string;
let intake: Intake;
let store: Awaited<ReturnType<typeof createFileStore>>;
let resultStore: Awaited<ReturnType<typeof createFileStore>>;
let plans: ReturnType<typeof createPlans>;

function build(extra: { ceilingBytes?: number } = {}): Intake {
  return createIntake({
    db: env.app,
    queue: env.queue,
    store,
    resultStore,
    plans,
    deadlines: env.deadlines,
    languages: LANGUAGES,
    ...extra,
  });
}

beforeAll(async () => {
  env = await setupQueueEnv();
  root = await makeRoot();
  store = await createFileStore(roomyOptions(root));
  resultStore = await createFileStore(roomyOptions(await makeRoot()));
  plans = createPlans({ databaseUrl: env.db.appUrl });
  intake = build();
  // a plan whose text limit the README exceeds
  await env.admin.query(
    "INSERT INTO plans (name, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once) VALUES ('tiny', 1000, 100, 10, 2)",
  );
});

afterAll(async () => {
  await plans?.close();
  await teardownQueueEnv(env);
  await removeRoots();
});

async function newAccount(plan?: string): Promise<{ accountId: string }> {
  const accountId = randomUUID();
  await ensureAccount(env.admin, accountId);
  if (plan) await env.admin.query('UPDATE accounts SET plan_name = $1 WHERE id = $2', [plan, accountId]);
  return { accountId };
}

async function one<T = any>(admin: Client, sql: string, values: unknown[] = []): Promise<T[]> {
  return (await admin.query(sql, values)).rows as T[];
}

async function counts(accountId: string): Promise<{ jobs: number; uploads: number; items: number; files: number; docs: number }> {
  const n = async (sql: string, values: unknown[] = []): Promise<number> => (await one(env.admin, sql, values))[0].n;
  return {
    jobs: await n('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [accountId]),
    uploads: await n('SELECT count(*)::int AS n FROM uploads WHERE account_id = $1', [accountId]),
    docs: await n('SELECT count(*)::int AS n FROM documents d JOIN jobs j ON j.id = d.job_id WHERE j.account_id = $1', [accountId]),
    // queue items and files are global in this throwaway database and store
    items: await n("SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'prepare'"),
    files: (await walkFiles(root)).filter((f) => !f.startsWith('.nest-storage')).length,
  };
}

function send(account: { accountId: string }, over: Record<string, unknown> = {}, text: string | Buffer = README) {
  return intake.intakeFile(account, {
    stream: Readable.from(Buffer.from(text)),
    declaredName: 'README.md',
    targetLanguage: 'uk',
    sourceLanguage: 'en',
    idempotencyKey: randomUUID(),
    ...over,
  } as any);
}

async function refused(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (error) {
    return String((error as { code?: unknown }).code);
  }
  return 'not refused';
}

describe('intake of a Markdown file', () => {
  test('a README is stored, read, admitted and enqueued, and reads back from the database', async () => {
    const account = await newAccount();
    const key = randomUUID();
    const result = await send(account, { idempotencyKey: key });
    expect(result.created).toBe(true);

    const [job] = await one(env.admin, 'SELECT * FROM jobs WHERE id = $1', [result.jobId]);
    expect(job).toMatchObject({
      account_id: account.accountId,
      idempotency_key: key,
      state: 'queued',
      source_language: 'en',
      source_language_origin: 'user',
      target_language: 'uk',
      upload_content_hash: createHash('sha256').update(README).digest('hex'),
    });
    expect(new Date(job.deadline_at).getTime()).toBeGreaterThan(Date.now());

    const [upload] = await one(env.admin, 'SELECT * FROM uploads WHERE id = $1', [result.uploadId]);
    expect(upload).toMatchObject({ account_id: account.accountId, state: 'released', detected_type: 'markdown' });
    expect(Number(upload.size)).toBe(Buffer.byteLength(README));
    const bytes: Buffer[] = [];
    for await (const chunk of await store.get(storageKey(upload.storage_key))) bytes.push(chunk as Buffer);
    const stored = Buffer.concat(bytes);
    expect(createHash('sha256').update(stored).digest('hex')).toBe(upload.content_sha256);
    expect(stored.toString('utf8')).toBe(README);

    const [limits] = await one(env.admin, 'SELECT * FROM job_limits WHERE job_id = $1', [result.jobId]);
    expect(limits).toMatchObject({ max_text_bytes: '170000', max_translations_at_once: 2 });

    const [document] = await one(env.admin, 'SELECT * FROM documents WHERE job_id = $1', [result.jobId]);
    const blockRows = await one(env.admin, 'SELECT * FROM blocks WHERE document_id = $1', [document.id]);
    const readBack = fromRows(
      { meta: document.meta },
      blockRows.map((b) => ({
        position: b.position,
        blockKey: b.block_key,
        kind: b.kind,
        sourceText: b.source_text,
        locator: b.locator,
        timing: b.timing,
        protectedSpans: b.protected_spans,
        translations: b.translations,
      })),
    );
    const expected = readDocument({ bytes: Buffer.from(README), name: 'README.md' });
    expect(readBack.blocks.length).toBe(expected.blocks.length);
    expect(readBack.blocks.length).toBeGreaterThan(8);
    expect(readBack.blocks.map((b) => b.text)).toEqual(expected.blocks.map((b) => b.text));
    expect(readBack.blocks.some((b) => b.kind === 'code')).toBe(true);

    const items = await one(env.admin, "SELECT name, data FROM pgboss.job WHERE name = 'prepare' AND singleton_key = $1", [result.jobId]);
    expect(items).toHaveLength(1);
    // The item names the job and the admitted size (the worker sizes the prepare deadline from it).
    expect(items[0].data).toEqual({ jobId: result.jobId, bytes: Buffer.byteLength(README) });
  });

  test('refused inputs leave no file, no upload, no job, no document and no queue item', async () => {
    const blocked = await newAccount();
    await env.admin.query('UPDATE accounts SET blocked_at = now() WHERE id = $1', [blocked.accountId]);
    const tiny = await newAccount('tiny');
    const full = await newAccount();
    const open = await newAccount();
    // two jobs in flight on the free plan (limit two)
    await send(full);
    await send(full);

    const cases: Array<[string, { accountId: string }, () => Promise<unknown>, string]> = [
      ['blocked account', blocked, () => send(blocked), 'account_blocked'],
      ['over the plan size limit', tiny, () => send(tiny), 'text_size_limit'],
      ['over the plan translations limit', full, () => send(full), 'translations_at_once_limit'],
      // each of these runs on an account with room for a job, so only its own guard can refuse it
      ['unsupported format', open, () => send(open, { declaredName: 'notes.docx' }, 'PK'), 'unsupported_type'],
      ['empty file', open, () => send(open, {}, ''), 'empty_file'],
      ['over the server ceiling', open, () => createCeilingIntake().intakeFile(open, {
        stream: Readable.from(Buffer.from(README)), declaredName: 'README.md', targetLanguage: 'uk', idempotencyKey: randomUUID(),
      }), 'file_too_large'],
      ['unknown target language, source given', open, () => send(open, { targetLanguage: 'xx' }), 'unsupported_language'],
      ['no source language', open, () => send(open, { sourceLanguage: undefined }), 'source_language_required'],
      ['unknown source language', open, () => send(open, { sourceLanguage: 'xx' }), 'unsupported_language'],
      ['pair the engine does not offer', open, () => send(open, { sourceLanguage: 'uk', targetLanguage: 'de' }), 'unsupported_language'],
      ['same source and target', open, () => send(open, { targetLanguage: 'en' }), 'same_language'],
      ['binary content named as Markdown', open, () => send(open, {}, Buffer.from([0x23, 0x20, 0x00, 0x01])), 'binary_in_text'],
    ];
    for (const [label, account, run, code] of cases) {
      const before = await counts(account.accountId);
      expect({ label, code: await refused(run()) }).toEqual({ label, code });
      expect({ label, after: await counts(account.accountId) }).toEqual({ label, after: before });
    }
  });

  test('the same key and request return the same job, a different request with that key is refused', async () => {
    const account = await newAccount();
    const key = randomUUID();
    const first = await send(account, { idempotencyKey: key });
    const before = await counts(account.accountId);
    const again = await send(account, { idempotencyKey: key });
    expect(again).toMatchObject({ jobId: first.jobId, created: false });
    expect(await counts(account.accountId)).toEqual(before);
    expect(await refused(send(account, { idempotencyKey: key, targetLanguage: 'de' }))).toBe('idempotency_conflict');
    expect(await counts(account.accountId)).toEqual(before);
  });

  test('five racing submissions of one account on the free plan create two jobs and leave two files', async () => {
    const account = await newAccount();
    const before = await counts(account.accountId);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => send(account)));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const codes = results.filter((r) => r.status === 'rejected').map((r: any) => r.reason.code);
    expect(ok).toBe(2);
    expect(codes).toEqual(['translations_at_once_limit', 'translations_at_once_limit', 'translations_at_once_limit']);
    const after = await counts(account.accountId);
    expect(after).toMatchObject({ jobs: 2, uploads: 2, docs: 2 });
    expect(after.files - before.files).toBe(2);
    expect(after.items - before.items).toBe(2);
  });

  test('a failure after the real queue insert, inside the transaction, rolls back the job, its rows, the queue item and the file', async () => {
    const account = await newAccount();
    const before = await counts(account.accountId);
    const seen: { insideTx?: number; jobVisible?: number } = {};
    const broken = createIntake({
      db: env.app,
      // The real insert goes through the transaction intake supplied; the failure comes after it, before the commit.
      queue: {
        enqueue: async (tx: any, item: any) => {
          // the transaction intake supplied is the one that holds the uncommitted job row
          const job = (await tx.$queryRaw`SELECT count(*)::int AS n FROM jobs WHERE id = ${item.data.jobId}::uuid`) as Array<{ n: number }>;
          seen.jobVisible = job[0]!.n;
          await env.queue.enqueue(tx, item);
          const inside = (await tx.$queryRaw`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'prepare'`) as Array<{ n: number }>;
          seen.insideTx = inside[0]!.n;
          throw new Error('queue down');
        },
      },
      store,
      plans,
      deadlines: env.deadlines,
      languages: LANGUAGES,
    });
    await expect(
      broken.intakeFile(account, { stream: Readable.from(Buffer.from(README)), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: randomUUID() }),
    ).rejects.toThrow('queue down');
    // the insert really happened inside the job's own transaction ...
    expect(seen.jobVisible).toBe(1);
    expect(seen.insideTx).toBe(before.items + 1);
    // ... and an independent connection sees nothing of it afterwards
    expect(await counts(account.accountId)).toEqual(before);
    const orphans = await one(
      env.admin,
      "SELECT count(*)::int AS n FROM pgboss.job p WHERE p.name = 'prepare' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id::text = p.singleton_key)",
    );
    expect(orphans[0].n).toBe(0);
    const stray = await one(env.admin, 'SELECT count(*)::int AS n FROM job_limits l WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id = l.job_id)');
    expect(stray[0].n).toBe(0);
  });

  test('the deadline is the configured allowance for the size of the file, for two sizes', async () => {
    const account = await newAccount();
    const allowance = (bytes: number): number => 1000 + bytes * 7;
    const custom = createIntake({
      db: env.app,
      queue: env.queue,
      store,
      plans,
      deadlines: { textJobDeadlineS: allowance },
      languages: LANGUAGES,
    });
    for (const text of ['# Hi\n', README]) {
      const t0 = Date.now();
      const result = await custom.intakeFile(account, {
        stream: Readable.from(Buffer.from(text)), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: randomUUID(),
      });
      const t1 = Date.now();
      const [job] = await one(env.admin, 'SELECT deadline_at FROM jobs WHERE id = $1', [result.jobId]);
      const at = new Date(job.deadline_at).getTime();
      const seconds = allowance(Buffer.byteLength(text));
      expect(at).toBeGreaterThanOrEqual(t0 + seconds * 1000);
      expect(at).toBeLessThanOrEqual(t1 + seconds * 1000);
    }
  });

  test('an omitted or empty source language is refused before anything is stored', async () => {
    const account = await newAccount();
    const before = await counts(account.accountId);
    expect(await refused(send(account, { sourceLanguage: undefined }))).toBe('source_language_required');
    expect(await refused(send(account, { sourceLanguage: '' }))).toBe('source_language_required');
    expect(await counts(account.accountId)).toEqual(before);
  });
});

describe('idempotency', () => {
  test('a replay returns the original upload even when another upload has the same bytes', async () => {
    const account = await newAccount();
    const first = await send(account, { idempotencyKey: 'k1' });
    const second = await send(account, { idempotencyKey: 'k2' });
    expect(second.uploadId).not.toBe(first.uploadId);
    expect(await send(account, { idempotencyKey: 'k2' })).toEqual({ jobId: second.jobId, uploadId: second.uploadId, created: false });
    expect(await send(account, { idempotencyKey: 'k1' })).toEqual({ jobId: first.jobId, uploadId: first.uploadId, created: false });
  });

  test('a replay is refused when the content or the source language differs', async () => {
    const account = await newAccount();
    const key = randomUUID();
    await send(account, { idempotencyKey: key });
    expect(await refused(send(account, { idempotencyKey: key }, README + 'more\n'))).toBe('idempotency_conflict');
    expect(await refused(send(account, { idempotencyKey: key, sourceLanguage: undefined }))).toBe('idempotency_conflict');
  });

  test('five concurrent calls with one key all return the one job, with one upload and one queue item', async () => {
    const account = await newAccount();
    const key = randomUUID();
    const before = await counts(account.accountId);
    const results = await Promise.all(Array.from({ length: 5 }, () => send(account, { idempotencyKey: key })));
    expect(new Set(results.map((r) => r.jobId)).size).toBe(1);
    expect(new Set(results.map((r) => r.uploadId)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const after = await counts(account.accountId);
    expect(after).toMatchObject({ jobs: 1, uploads: 1, docs: 1 });
    expect(after.items - before.items).toBe(1);
    expect(after.files - before.files).toBe(1);
  });

  test('a replay still succeeds when the store has become full', async () => {
    const smallRoot = await makeRoot();
    let freeBytes = 10000;
    const small = await createFileStore({
      root: smallRoot,
      freeSpaceFloorBytes: 100,
      freeSpaceFloorPercent: 0,
      volumeSpace: async () => ({ freeBytes, totalBytes: 1e6 }),
    });
    const full = createIntake({ db: env.app, queue: env.queue, store: small, plans, deadlines: env.deadlines, languages: LANGUAGES });
    const account = await newAccount();
    const key = randomUUID();
    const request = () => ({ stream: Readable.from(Buffer.from('# Hello\n')), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: key });
    const first = await full.intakeFile(account, request());
    const before = await counts(account.accountId);
    freeBytes = 50;
    // a new request is refused for lack of space, the replay is not
    expect(await refused(full.intakeFile(account, { ...request(), idempotencyKey: randomUUID() }))).toBe('storage_full');
    expect(await full.intakeFile(account, request())).toEqual({ ...first, created: false });
    expect(await counts(account.accountId)).toEqual(before);
  });

  test('a replay still succeeds after the account moved to a plan the file no longer fits', async () => {
    const account = await newAccount();
    const key = randomUUID();
    const first = await send(account, { idempotencyKey: key });
    await env.admin.query("UPDATE accounts SET plan_name = 'tiny' WHERE id = $1", [account.accountId]);
    const before = await counts(account.accountId);
    expect(await send(account, { idempotencyKey: key })).toEqual({ ...first, created: false });
    expect(await counts(account.accountId)).toEqual(before);
    // while a new request of the same size is refused under the new plan
    expect(await refused(send(account))).toBe('text_size_limit');
  });
});

describe('plan limit at admission', () => {
  test('a plan change while the stream is paused cannot admit bytes above the limit the job records', async () => {
    const account = await newAccount();
    const before = await counts(account.accountId);
    let reached!: () => void;
    const atPause = new Promise<void>((resolve) => { reached = resolve; });
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    const body = Buffer.alloc(101, 'a');
    const stream = Readable.from((async function* () {
      yield body.subarray(0, 50);
      reached();
      await paused;
      yield body.subarray(50);
    })());
    const running = refused(intake.intakeFile(account, { stream, declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: randomUUID() }));
    await atPause;
    await env.admin.query("UPDATE accounts SET plan_name = 'tiny' WHERE id = $1", [account.accountId]);
    resume();
    expect(await running).toBe('text_size_limit');
    expect(await counts(account.accountId)).toEqual(before);
  });
});

describe('plan limit at admission, between the early check and the transaction', () => {
  test('a plan change while the file is being stored cannot admit a file above the limit the job records', async () => {
    const account = await newAccount();
    const before = await counts(account.accountId);
    let reached!: () => void;
    const atPut = new Promise<void>((resolve) => { reached = resolve; });
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    const slow = Object.create(store) as typeof store;
    slow.put = async (key, source, options) => {
      reached();
      await paused;
      return store.put(key, source, options);
    };
    const racing = createIntake({ db: env.app, queue: env.queue, store: slow, plans, deadlines: env.deadlines, languages: LANGUAGES });
    const running = refused(racing.intakeFile(account, {
      stream: Readable.from(Buffer.alloc(101, 'a')), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: randomUUID(),
    }));
    await atPut;
    await env.admin.query("UPDATE accounts SET plan_name = 'tiny' WHERE id = $1", [account.accountId]);
    resume();
    expect(await running).toBe('text_size_limit');
    expect(await counts(account.accountId)).toEqual(before);
  });
});

describe('a matching request that fails admission after the early lookup resolves to the committed job', () => {
  function smallStore(state: { freeBytes: number; root?: string }): Promise<typeof store> {
    return makeRoot().then((smallRoot) => {
      state.root = smallRoot;
      return createFileStore({
        root: smallRoot,
        freeSpaceFloorBytes: 100,
        freeSpaceFloorPercent: 0,
        volumeSpace: async () => ({ freeBytes: state.freeBytes, totalBytes: 1e6 }),
      });
    });
  }
  const request = (key: string) => ({
    stream: Readable.from(Buffer.from('# Hello\n')), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: key,
  });

  test('B paused before its write, A commits, the store fills, B resumes: B returns A\'s job and upload', async () => {
    const space: { freeBytes: number; root?: string } = { freeBytes: 10000 };
    const small = await smallStore(space);
    let reached!: () => void;
    const atPut = new Promise<void>((resolve) => { reached = resolve; });
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    const slow = Object.create(small) as typeof small;
    slow.put = async (key, source, options) => {
      reached();
      await paused;
      return small.put(key, source, options);
    };
    const a = createIntake({ db: env.app, queue: env.queue, store: small, plans, deadlines: env.deadlines, languages: LANGUAGES });
    const b = createIntake({ db: env.app, queue: env.queue, store: slow, plans, deadlines: env.deadlines, languages: LANGUAGES });
    const account = await newAccount();
    const key = randomUUID();
    const before = await counts(account.accountId);
    const running = b.intakeFile(account, request(key));
    const settled = running.then((value) => ({ value }), (error) => ({ error }));
    await atPut;
    const first = await a.intakeFile(account, request(key));
    expect(first.created).toBe(true);
    space.freeBytes = 50;
    resume();
    const second = await settled;
    expect(second).toEqual({ value: { jobId: first.jobId, uploadId: first.uploadId, created: false } });
    const after = await counts(account.accountId);
    expect(after).toMatchObject({ jobs: 1, uploads: 1, docs: 1 });
    expect(after.items - before.items).toBe(1);
    // the store of this test holds exactly the one file of the committed job
    expect((await walkFiles(space.root!)).filter((f) => !f.startsWith('.nest-storage'))).toHaveLength(1);
  });

  test('a different request under that key still gets idempotency_conflict when its admission fails', async () => {
    const space = { freeBytes: 10000 };
    const small = await smallStore(space);
    const a = createIntake({ db: env.app, queue: env.queue, store: small, plans, deadlines: env.deadlines, languages: LANGUAGES });
    const account = await newAccount();
    const key = randomUUID();
    await a.intakeFile(account, request(key));
    space.freeBytes = 50;
    // the same key with another target language, also a request the store would refuse: a conflict, not a refusal
    expect(await refused(a.intakeFile(account, { ...request(key), targetLanguage: 'xx' }))).toBe('idempotency_conflict');
  });

  test('an identical retry makes no engine call and no store write, even when both now refuse', async () => {
    let languageCalls = 0;
    let putCalls = 0;
    let engineUp = true;
    const space = { freeBytes: 10000 };
    const small = await smallStore(space);
    const counting = Object.create(small) as typeof small;
    counting.put = async (key, source, options) => {
      putCalls += 1;
      return small.put(key, source, options);
    };
    const languages = async () => {
      languageCalls += 1;
      if (!engineUp) throw new Error('engine_unavailable');
      return LANGUAGES();
    };
    const c = createIntake({ db: env.app, queue: env.queue, store: counting, plans, deadlines: env.deadlines, languages });
    const account = await newAccount();
    const key = randomUUID();
    const first = await c.intakeFile(account, request(key));
    expect({ languageCalls, putCalls }).toEqual({ languageCalls: 1, putCalls: 1 });
    engineUp = false;
    space.freeBytes = 50;
    const before = await counts(account.accountId);
    expect(await c.intakeFile(account, request(key))).toEqual({ ...first, created: false });
    expect({ languageCalls, putCalls }).toEqual({ languageCalls: 1, putCalls: 1 });
    expect(await counts(account.accountId)).toEqual(before);
    // changed content under the key is still a conflict, with the engine down
    expect(await refused(c.intakeFile(account, { ...request(key), stream: Readable.from(Buffer.from('# Other\n')) }))).toBe('idempotency_conflict');
    expect({ languageCalls, putCalls }).toEqual({ languageCalls: 1, putCalls: 1 });
  });

  test('a matching request whose language lookup fails after the early miss resolves to the committed job', async () => {
    const account = await newAccount();
    const key = randomUUID();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atLanguages = new Promise<void>((resolve) => { reached = resolve; });
    const b = createIntake({
      db: env.app, queue: env.queue, store, plans, deadlines: env.deadlines,
      languages: async () => { reached(); await gate; throw new Error('engine_unavailable'); },
    });
    const settled = b.intakeFile(account, request(key)).then((value) => ({ value }), (error) => ({ error }));
    await atLanguages;
    const first = await intake.intakeFile(account, request(key));
    release();
    expect(await settled).toEqual({ value: { ...first, created: false } });
  });
});

describe('a key already used is resolved from the bytes and the key alone, before any admission dependency', () => {
  const small = '# Hello\n';

  test('after a downgrade, changed content or languages under the key are idempotency_conflict, not a size refusal', async () => {
    const account = await newAccount();
    const key = 'k1';
    const first = await send(account, { idempotencyKey: key }, small);
    await env.admin.query("UPDATE accounts SET plan_name = 'tiny' WHERE id = $1", [account.accountId]);
    const before = await counts(account.accountId);
    // 101 bytes do not fit the tiny plan (100), and the content differs from the accepted one
    expect(await refused(send(account, { idempotencyKey: key }, Buffer.alloc(101, 'a')))).toBe('idempotency_conflict');
    // the accepted body is itself above the tiny plan here; only the language pair differs
    const bigKey = 'k2';
    await env.admin.query("UPDATE accounts SET plan_name = 'free' WHERE id = $1", [account.accountId]);
    const second = await send(account, { idempotencyKey: bigKey });
    await env.admin.query("UPDATE accounts SET plan_name = 'tiny' WHERE id = $1", [account.accountId]);
    expect(await refused(send(account, { idempotencyKey: bigKey, targetLanguage: 'de' }))).toBe('idempotency_conflict');
    // identical requests still return the original ids
    expect(await send(account, { idempotencyKey: key }, small)).toEqual({ jobId: first.jobId, uploadId: first.uploadId, created: false });
    expect(await send(account, { idempotencyKey: bigKey })).toEqual({ jobId: second.jobId, uploadId: second.uploadId, created: false });
    const after = await counts(account.accountId);
    expect(after.jobs - before.jobs).toBe(1);
  });

  // B misses the key lookup, is held at the gate's plan reader, A commits under the key, the plan is downgraded, B resumes.
  async function raceAtGate(aBody: string | Buffer, bBody: string | Buffer) {
    const account = await newAccount();
    const key = randomUUID();
    let reached!: () => void;
    const atReader = new Promise<void>((resolve) => { reached = resolve; });
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    let firstCall = true;
    const heldPlans = {
      limitsFor: async (id: string) => {
        if (firstCall) {
          firstCall = false;
          reached();
          await paused;
        }
        return plans.limitsFor(id);
      },
    };
    const b = createIntake({ db: env.app, queue: env.queue, store, plans: heldPlans, deadlines: env.deadlines, languages: LANGUAGES });
    const before = await counts(account.accountId);
    const settled = b.intakeFile(account, {
      stream: Readable.from(Buffer.from(bBody)), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: key,
    }).then((value) => ({ value }), (error) => ({ error: String((error as { code?: unknown }).code) }));
    await atReader;
    const first = await send(account, { idempotencyKey: key }, aBody);
    await env.admin.query("UPDATE accounts SET plan_name = 'tiny' WHERE id = $1", [account.accountId]);
    resume();
    return { account, first, before, result: await settled };
  }

  test('B held at the gate plan reader after the key miss, A commits, plan downgraded: B returns A\'s ids', async () => {
    const body = Buffer.alloc(101, 'a');
    const { account, first, before, result } = await raceAtGate(body, body);
    expect(first.created).toBe(true);
    expect(result).toEqual({ value: { jobId: first.jobId, uploadId: first.uploadId, created: false } });
    const after = await counts(account.accountId);
    expect(after).toMatchObject({ jobs: 1, uploads: 1, docs: 1 });
    expect(after.items - before.items).toBe(1);
    expect(after.files - before.files).toBe(1);
  });

  test('the same race with different content under the key gives idempotency_conflict, not the size refusal', async () => {
    const { account, before, result } = await raceAtGate(small, Buffer.alloc(101, 'a'));
    expect(result).toEqual({ error: 'idempotency_conflict' });
    const after = await counts(account.accountId);
    expect(after).toMatchObject({ jobs: 1, uploads: 1, docs: 1 });
    expect(after.files - before.files).toBe(1);
  });

  test('an identical retry returns the original ids while the plan reader never answers, with no plan, language or store call', async () => {
    const account = await newAccount();
    const key = randomUUID();
    const first = await send(account, { idempotencyKey: key }, small);
    let planCalls = 0;
    let languageCalls = 0;
    let putCalls = 0;
    const counting = Object.create(store) as typeof store;
    counting.put = async (k, source, options) => {
      putCalls += 1;
      return store.put(k, source, options);
    };
    const hanging = createIntake({
      db: env.app,
      queue: env.queue,
      store: counting,
      plans: { limitsFor: () => { planCalls += 1; return new Promise(() => undefined); } },
      deadlines: env.deadlines,
      languages: async () => { languageCalls += 1; return LANGUAGES(); },
    });
    const result = await hanging.intakeFile(account, {
      stream: Readable.from(Buffer.from(small)), declaredName: 'README.md', targetLanguage: 'uk', sourceLanguage: 'en', idempotencyKey: key,
    });
    expect(result).toEqual({ jobId: first.jobId, uploadId: first.uploadId, created: false });
    expect({ planCalls, languageCalls, putCalls }).toEqual({ planCalls: 0, languageCalls: 0, putCalls: 0 });
  }, 5000);
});

describe('the plan size is checked on the streamed bytes before the file is parsed', () => {
  test('an over-plan body that is also invalid for the parser gets the size refusal', async () => {
    const account = await newAccount('tiny');
    const before = await counts(account.accountId);
    expect(await refused(send(account, {}, Buffer.alloc(101, 0)))).toBe('text_size_limit');
    expect(await counts(account.accountId)).toEqual(before);
  });

  test('an 11 MiB Markdown upload on the free plan gets the plan refusal, not the parser one', async () => {
    const account = await newAccount();
    expect(await refused(send(account, {}, Buffer.alloc(11 * 1024 * 1024, 'a')))).toBe('text_size_limit');
  });

  test('the gate itself never builds a ReleasedFile above the plan', async () => {
    const account = await newAccount('tiny');
    const run = (size: number) => releaseFile({ ceilingBytes: 1e6, plans }, account.accountId, {
      stream: Readable.from(Buffer.alloc(size, 'a')), declaredName: 'README.md',
    });
    expect(await refused(run(101))).toBe('text_size_limit');
    expect((await run(100)).size).toBe(100);
  });
});

describe('reading a job back', () => {
  async function restarted(): Promise<{ intake: Intake; close: () => Promise<void> }> {
    // every client is new: a fresh database client and a fresh plans reader
    const db = createDbClient({ url: env.db.appUrl, poolSize: 4 });
    const freshPlans = createPlans({ databaseUrl: env.db.appUrl });
    return {
      intake: createIntake({ db, queue: env.queue, store, resultStore, plans: freshPlans, deadlines: env.deadlines, languages: LANGUAGES }),
      close: async () => { await freshPlans.close(); await db.$disconnect(); },
    };
  }

  test('the owner reads the status of a job after a restart and no other account does', async () => {
    const owner = await newAccount();
    const other = await newAccount();
    const submitted = await send(owner);
    const again = await restarted();
    try {
      const status = await again.intake.getStatus(owner, submitted.jobId);
      expect(status).toMatchObject({
        jobId: submitted.jobId,
        uploadId: submitted.uploadId,
        state: 'queued',
        sourceLanguage: 'en',
        targetLanguage: 'uk',
        errorCode: null,
      });
      expect(new Date(status.deadlineAt).getTime()).toBeGreaterThan(Date.now());
      expect(await refused(again.intake.getStatus(other, submitted.jobId))).toBe('job_not_found');
      expect(await refused(again.intake.getStatus(owner, randomUUID()))).toBe('job_not_found');
      expect(await refused(again.intake.getStatus(owner, 'not-a-uuid'))).toBe('job_not_found');
    } finally {
      await again.close();
    }
  });

  test('the output is the translated file, only for a succeeded job, only for its account', async () => {
    const owner = await newAccount();
    const other = await newAccount();
    const submitted = await send(owner);
    const again = await restarted();
    try {
      // not yet translated and finished
      expect(await refused(again.intake.getOutput(owner, submitted.jobId))).toBe('output_not_ready');

      // A succeeded job whose document names no output is not ready either.
      await env.admin.query("UPDATE jobs SET state = 'succeeded' WHERE id = $1", [submitted.jobId]);
      expect(await refused(again.intake.getOutput(owner, submitted.jobId))).toBe('output_not_ready');

      // The output is the object the document names, whatever the block rows hold.
      const key = newStorageKey();
      await resultStore.put(key, Readable.from([Buffer.from('# TR title\n\n```sh\nnpm i\n```\n')]));
      await env.admin.query('UPDATE documents SET output_key = $1 WHERE job_id = $2', [key.value, submitted.jobId]);

      const output = await again.intake.getOutput(owner, submitted.jobId);
      const chunks: Buffer[] = [];
      for await (const chunk of output.stream) chunks.push(Buffer.from(chunk as Buffer));
      const text = Buffer.concat(chunks).toString('utf8');
      expect(text).toBe('# TR title\n\n```sh\nnpm i\n```\n');
      expect(output.name).toBe('translated-uk.md');

      expect(await refused(again.intake.getOutput(other, submitted.jobId))).toBe('job_not_found');
      expect(await refused(again.intake.getOutput(owner, randomUUID()))).toBe('job_not_found');
    } finally {
      await again.close();
    }
  });

  test('a failed job has no output: the refusal says the job failed and names its error code', async () => {
    const owner = await newAccount();
    const submitted = await send(owner);
    const again = await restarted();
    try {
      await env.admin.query("UPDATE jobs SET state = 'failed', error_code = 'pdf_encrypted' WHERE id = $1", [submitted.jobId]);
      const error = await again.intake.getOutput(owner, submitted.jobId).then(
        () => undefined,
        (caught: unknown) => caught as { code?: string; message?: string; next_step?: string },
      );
      expect(error?.code).toBe('job_failed');
      expect(error?.message).toContain('pdf_encrypted');
      expect(error?.next_step).not.toMatch(/wait/i);
    } finally {
      await again.close();
    }
  });
});

function createCeilingIntake(): Intake {
  return build({ ceilingBytes: 100 });
}
