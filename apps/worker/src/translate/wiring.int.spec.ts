import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { startThresholds } from '@document-translator/accepted-translation';
import { createEngineAdapter } from '@document-translator/engine';
import { createIntake } from '@document-translator/intake';
import { createMemo } from '@document-translator/memo';
import { createPlans } from '@document-translator/plans';
import { registerTranslateStages } from '@document-translator/translate';
import { createFileStore, storageKey } from '@document-translator/storage';
import { createRealIntakePort } from '../../../api/src/jobs/real-intake';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from '../../../../packages/engine/src/testing/stub-engine';
import { ensureAccount } from '../../../../packages/db/test/helpers/rows';
import { setupQueueEnv, teardownQueueEnv } from '../../../../packages/queue/test/queue-helpers';
import type { QueueEnv } from '../../../../packages/queue/test/queue-helpers';
import { makeRoot, removeRoots, roomyOptions } from '../../../../packages/storage/testing';
import { workerHandlers } from '../generated/handlers';
import { setTranslateDeps } from './context';

/** A Cyrillic word the stand-in puts in front of every answer, so the check sees a translated text. */
const PREFIX = String.fromCodePoint(0x43f, 0x435, 0x440, 0x435, 0x43a, 0x43b, 0x430, 0x434) + ': ';

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function handlerOf(kind: string) {
  const entry = workerHandlers.find((e) => e.module.kind === kind);
  if (entry === undefined) throw new Error(`the worker registers no handler of kind ${kind}`);
  return entry.module as { handle(held: any, signal: AbortSignal): Promise<void> | void };
}

// The choke point of the whole road: what the REAL intake commits is what the REAL worker handlers (from the worker's
// registry) consume, and what they commit is what the REAL API output port hands to the downloader.
describe('one Markdown file, from the real intake to the downloaded translation', () => {
  let env: QueueEnv;
  let stub: Awaited<ReturnType<typeof startStubEngine>>;
  let plans: ReturnType<typeof createPlans>;

  beforeAll(async () => {
    env = await setupQueueEnv();
    stub = await startStubEngine();
    stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: PREFIX + String((request.body as any).q) } }));
    plans = createPlans({ databaseUrl: env.db.appUrl });
  });
  afterAll(async () => {
    setTranslateDeps(undefined);
    await plans?.close();
    await stub?.close();
    await teardownQueueEnv(env);
    await removeRoots();
  });

  const stateOf = async (jobId: string): Promise<string> => (await env.admin.query('SELECT state FROM jobs WHERE id = $1', [jobId])).rows[0].state;

  test('hello.md goes in as English and comes out as the stored Ukrainian file, with the states queued, running, succeeded', async () => {
    const uploadStore = await createFileStore(roomyOptions(await makeRoot()));
    const resultStore = await createFileStore(roomyOptions(await makeRoot()));
    const intake = createIntake({
      db: env.app,
      queue: env.queue,
      store: uploadStore,
      resultStore,
      plans,
      deadlines: env.deadlines,
      languages: async () => [{ code: 'en', name: 'English', targets: ['uk'] }],
    });
    const account = { accountId: randomUUID() };
    await ensureAccount(env.admin, account.accountId);

    const submitted = await intake.intakeFile(account, {
      stream: Readable.from([Buffer.from('# Hello world\n\nThe value is 42.\n')]),
      declaredName: 'hello.md',
      declaredType: 'text/markdown',
      sourceLanguage: 'en',
      targetLanguage: 'uk',
      idempotencyKey: randomUUID(),
    });
    const { jobId } = submitted;
    expect(await stateOf(jobId)).toBe('queued');

    startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
    setTranslateDeps(
      registerTranslateStages({
        db: env.app,
        queue: env.queue,
        memo: createMemo({ db: env.app, leaseMs: 30_000, pollIntervalMs: 100 }),
        engine: createEngineAdapter({ baseUrl: stub.url, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: 5000, retries: 0 }),
        store: uploadStore,
        resultStore,
        deadlines: env.deadlines,
        identity: { engineId: 'libretranslate', imageDigest: DEFAULT_DIGEST, modelVersion: 'libretranslate test' },
        capMicros: 1_000_000,
        lowConfidenceShare: 0.2,
      }),
    );

    // The deadline of the prepare item grows with the admitted size, which the handler reads from the upload row: the
    // item carries nothing but the job id.
    const prepareModule = workerHandlers.find((e) => e.module.kind === 'prepare')!.module as { deadline: (data: unknown) => Promise<number> };
    const admitted = Buffer.byteLength('# Hello world\n\nThe value is 42.\n');
    expect(await prepareModule.deadline({ jobId })).toBe(env.deadlines.prepareHandlerDeadlineTextS(admitted));
    expect(env.deadlines.prepareHandlerDeadlineTextS(admitted)).toBeLessThan(env.deadlines.prepareHandlerDeadlineTextS(env.deadlines.base.TEXT_FILE_CEILING_BYTES));

    // The prepare item is exactly what the intake enqueued; the handler of the worker's registry runs it unchanged.
    const prepare = await env.queue.fetch('prepare');
    expect(prepare).not.toBeNull();
    expect(prepare.data.jobId).toBe(jobId);
    await handlerOf('prepare').handle(prepare, new AbortController().signal);
    expect(await stateOf(jobId)).toBe('running');

    let units = 0;
    for (;;) {
      const held = await env.queue.fetch('unit');
      if (held === null) break;
      units++;
      await handlerOf('unit').handle(held, new AbortController().signal);
    }
    expect(units).toBeGreaterThan(0);
    expect(await stateOf(jobId)).toBe('running');

    for (;;) {
      const held = await env.queue.fetch('finalize');
      if (held === null) break;
      await handlerOf('finalize').handle(held, new AbortController().signal);
    }
    expect(await stateOf(jobId)).toBe('succeeded');

    const states = (await env.admin.query("SELECT state, payload FROM job_events WHERE job_id = $1 AND kind = 'state_changed' ORDER BY seq", [jobId])).rows.map(
      (row) => `${row.payload.from}>${row.state}`,
    );
    // The database function has no direct received -> queued move: admission passes through `checking`.
    expect(states).toEqual(['received>checking', 'checking>queued', 'queued>running', 'running>succeeded']);

    // The download goes through the real API port and is the object the document names, byte for byte.
    const outputKey = (await env.admin.query('SELECT output_key FROM documents WHERE job_id = $1', [jobId])).rows[0].output_key as string;
    expect(typeof outputKey).toBe('string');
    const stored = await readAll(await resultStore.get(storageKey(outputKey)));
    const port = createRealIntakePort(intake, env.app);
    const found = await port.getOutput(account, jobId);
    if ('refusal' in found || found.stream === undefined) throw new Error('the port gave no stream');
    const downloaded = await readAll(found.stream);
    expect(downloaded.equals(stored)).toBe(true);
    expect(found.filename).toBe('translated-uk.md');
    const text = downloaded.toString('utf8');
    expect(text).toContain(PREFIX + 'Hello world');
    expect(text).toContain('42');
  });
});
