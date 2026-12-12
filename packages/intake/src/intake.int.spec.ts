import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Client } from 'pg';
import { fromRows } from '../../document-model/src';
import { readDocument } from '../../formats/src';
import { createPlans } from '../../plans/src';
import { createFileStore, storageKey } from '../../storage/src';
import { makeRoot, removeRoots, roomyOptions, walkFiles } from '../../storage/testing';
import { ensureAccount } from '../../db/test/helpers/rows';
import { setupQueueEnv, teardownQueueEnv } from '../../queue/test/queue-helpers';
import type { QueueEnv } from '../../queue/test/queue-helpers';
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
let plans: ReturnType<typeof createPlans>;

function build(extra: { ceilingBytes?: number } = {}): Intake {
  return createIntake({
    db: env.app,
    queue: env.queue,
    store,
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
      state: 'received',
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
    expect(items[0].data).toEqual({ jobId: result.jobId });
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
      ['unknown target language, no source', open, () => send(open, { targetLanguage: 'xx', sourceLanguage: undefined }), 'unsupported_language'],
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

  test('a failure after the transaction wrote its rows leaves no row, no queue item and no file', async () => {
    const account = await newAccount();
    const before = await counts(account.accountId);
    const broken = createIntake({
      db: env.app,
      queue: { enqueue: async () => { throw new Error('queue down'); } },
      store,
      plans,
      deadlines: env.deadlines,
      languages: LANGUAGES,
    });
    await expect(
      broken.intakeFile(account, { stream: Readable.from(Buffer.from(README)), declaredName: 'README.md', targetLanguage: 'uk', idempotencyKey: randomUUID() }),
    ).rejects.toThrow('queue down');
    expect(await counts(account.accountId)).toEqual(before);
  });
});

function createCeilingIntake(): Intake {
  return build({ ceilingBytes: 100 });
}
