import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { startThresholds } from '@document-translator/accepted-translation';
import { createEngineAdapter } from '@document-translator/engine';
import { createIntake } from '@document-translator/intake';
import { createMemo } from '@document-translator/memo';
import { createPlans } from '@document-translator/plans';
import { registerTranslateStages } from '@document-translator/translate';
import type { TranslateDeps } from '@document-translator/translate';
import { StorageError, createFileStore, storageKey } from '@document-translator/storage';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from '../../../../packages/engine/src/testing/stub-engine';
import { ensureAccount } from '../../../../packages/db/test/helpers/rows';
import { setupQueueEnv, teardownQueueEnv } from '../../../../packages/queue/test/queue-helpers';
import type { QueueEnv } from '../../../../packages/queue/test/queue-helpers';
import { makeRoot, removeRoots, roomyOptions } from '../../../../packages/storage/testing';
import { bridgeTranslate } from '../pdf-bridge/bridge';
import { createBridgeServer } from '../pdf-bridge/server';
import { createPdfEngineClient } from './client';
import { newRun, runRegistry } from './registry';
import { handlePdfRun } from './run';

const SUPERVISOR_DIR = path.resolve(__dirname, '../../../../services/pdf-engine/supervisor');
const PREFIX = String.fromCodePoint(0x43f, 0x435, 0x440, 0x435, 0x43a, 0x43b, 0x430, 0x434) + ': ';

/** A PDF with `pages` pages, each carrying the given strings (an empty list gives a page without text). */
function pdf(pages: string[][], extra = ''): Buffer {
  const objects: string[] = [];
  const kids: string[] = [];
  pages.forEach((strings, i) => {
    const text = strings.map((s, j) => `BT /F1 12 Tf 72 ${720 - j * 20} Td (${s}) Tj ET`).join('\n');
    kids.push(`${10 + i * 2} 0 R`);
    objects.push(`${10 + i * 2} 0 obj << /Type /Page /Parent 2 0 R /Contents ${11 + i * 2} 0 R >> endobj`);
    objects.push(`${11 + i * 2} 0 obj << /Length ${text.length} >> stream\n${text}\nendstream endobj`);
  });
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >> endobj\n` +
      `${objects.join('\n')}\ntrailer << /Root 1 0 R ${extra} >>\n%%EOF\n`,
  );
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

describe('a PDF from the real intake to a downloaded translated PDF, through the real supervisor with the engine stand-in', () => {
  let env: QueueEnv;
  let stub: Awaited<ReturnType<typeof startStubEngine>>;
  let plans: ReturnType<typeof createPlans>;
  let supervisor: ChildProcess;
  let work: string;
  let modeFile: string;
  let bridge: ReturnType<typeof createBridgeServer>;
  let deps: TranslateDeps;
  let uploadStore: Awaited<ReturnType<typeof createFileStore>>;
  let resultStore: Awaited<ReturnType<typeof createFileStore>>;
  let intake: ReturnType<typeof createIntake>;
  let engineCalls = 0;
  // What the translation engine stub does: translate, fail with a 500, or answer with the source text (a refused answer).
  let engineBehavior: 'prefix' | 'error' | 'echo' | 'same' = 'prefix';
  const client = { current: createPdfEngineClient('http://127.0.0.1:1') };

  beforeAll(async () => {
    env = await setupQueueEnv({ kinds: ['pdf-run', 'prepare', 'unit', 'finalize'] });
    stub = await startStubEngine();
    stub.on('POST /translate', (request: any) => {
      engineCalls++;
      if (engineBehavior === 'error') return { status: 500, json: { error: 'engine down' } };
      if (engineBehavior === 'same') return { status: 200, json: { translatedText: String((request.body as any).q) } };
      // A refused answer: the placeholder of the source is lost, so the bridge keeps the source text.
      if (engineBehavior === 'echo' && String((request.body as any).q).includes('{v')) return { status: 200, json: { translatedText: PREFIX + String((request.body as any).q).replace(/\{v\d+\}/g, '') } };
      return { status: 200, json: { translatedText: PREFIX + String((request.body as any).q) } };
    });
    plans = createPlans({ databaseUrl: env.db.appUrl });
    startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
    uploadStore = await createFileStore(roomyOptions(await makeRoot()));
    resultStore = await createFileStore(roomyOptions(await makeRoot()));
    deps = registerTranslateStages({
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
    });
    intake = createIntake({
      db: env.app, queue: env.queue, store: uploadStore, resultStore, plans, deadlines: env.deadlines,
      languages: async () => [{ code: 'en', name: 'English', targets: ['uk'] }],
    });

    const bridgePort = await freePort();
    bridge = createBridgeServer(() => deps, 20_000);
    await new Promise<void>((resolve) => bridge.listen(bridgePort, '127.0.0.1', () => resolve()));

    work = mkdtempSync(path.join(tmpdir(), 'pdf-supervisor-'));
    modeFile = path.join(work, 'mode');
    writeFileSync(modeFile, 'normal');
    const port = await freePort();
    const standIn = path.join(SUPERVISOR_DIR, 'stand_in.py');
    supervisor = spawn('python3', [path.join(SUPERVISOR_DIR, 'supervisor.py')], {
      stdio: 'ignore',
      env: {
        ...process.env,
        PDF_LISTEN: `127.0.0.1:${port}`,
        PDF_WORK_DIR: path.join(work, 'runs'),
        PDF_BRIDGE_URL: `http://127.0.0.1:${bridgePort}`,
        STAND_IN_MODE_FILE: modeFile,
        PDF_ENGINE_COMMAND: JSON.stringify([
          'python3', standIn, 'engine', '--clitranslator', '--clitranslator-command', `python3 ${path.join(SUPERVISOR_DIR, 'translate_cmd.py')}`,
          '--clitranslator-timeout', '300', '--lang-in', '{source}', '--lang-out', '{target}', '--output', '{outdir}', '{input}',
        ]),
        PDF_INSPECT_COMMAND: JSON.stringify(['python3', standIn, 'inspect', '{input}']),
      },
    });
    client.current = createPdfEngineClient(`http://127.0.0.1:${port}`);
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break; } catch { /* not up yet */ }
      await sleep(100);
    }
  });

  afterAll(async () => {
    // Stopped by the pid recorded at spawn.
    if (supervisor?.pid !== undefined) supervisor.kill('SIGKILL');
    await new Promise<void>((resolve) => (bridge ? bridge.close(() => resolve()) : resolve()));
    if (work) rmSync(work, { recursive: true, force: true });
    await plans?.close();
    await stub?.close();
    await teardownQueueEnv(env);
    await removeRoots();
  });

  async function submit(bytes: Buffer, name = 'doc.pdf') {
    const account = { accountId: randomUUID() };
    await ensureAccount(env.admin, account.accountId);
    const { jobId } = await intake.intakeFile(account, {
      stream: Readable.from([bytes]), declaredName: name, declaredType: 'application/pdf',
      sourceLanguage: 'en', targetLanguage: 'uk', idempotencyKey: randomUUID(),
    });
    return { account, jobId };
  }
  const stateOf = async (jobId: string): Promise<{ state: string; error_code: string | null }> =>
    (await env.admin.query('SELECT state, error_code FROM jobs WHERE id = $1', [jobId])).rows[0];
  const runItem = async (options: { signal?: AbortSignal } = {}) => {
    const held = await env.queue.fetch('pdf-run');
    expect(held).not.toBeNull();
    await handlePdfRun(deps, client.current, held, options.signal ?? new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
    return held;
  };

  test('a text PDF ends as a succeeded job whose output is a PDF with the same page count and translated text', async () => {
    const input = pdf([['Hello world', 'The value is 42'], ['Second page']]);
    const { account, jobId } = await submit(input);
    expect((await stateOf(jobId)).state).toBe('queued');
    await runItem();
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    const outputKey = (await env.admin.query('SELECT output_key FROM documents WHERE job_id = $1', [jobId])).rows[0].output_key as string;
    const output = await readAll(await resultStore.get(storageKey(outputKey)));
    expect(output.subarray(0, 5).toString()).toBe('%PDF-');
    expect((output.toString('utf8').match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length).toBe(2);
    const text = output.toString('utf8');
    expect(text).toContain(PREFIX + 'Hello world');
    expect(text).toContain(PREFIX + 'Second page');
    expect(text).toContain('42');
    const downloaded = await intake.getOutput(account, jobId);
    expect(downloaded.name).toBe('translated-uk.pdf');
    expect(runRegistry.size()).toBe(0);
  });

  test('a result that cannot be stored because the volume is under its free-space floor ends the job with storage_full, not unit_dead and not a retry', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Hello world', 'The value is 42']]));
    const fullStore = { ...resultStore, put: async () => { throw new StorageError('storage_full'); }, delete: async () => undefined } as typeof resultStore;
    const held = await env.queue.fetch('pdf-run');
    expect(held).not.toBeNull();
    await handlePdfRun({ ...deps, resultStore: fullStore }, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
    expect(await stateOf(jobId)).toEqual({ state: 'failed', error_code: 'storage_full' });
    expect(await env.queue.fetch('pdf-run')).toBeNull();
  });

  test('a result put that fails with an EIO (storage_write_failed) is rethrown for a retry: the job gets no failure code', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Hello world', 'The value is 42']]));
    const eio = Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' });
    const brokenStore = { ...resultStore, put: async () => { throw new StorageError('storage_write_failed', { cause: eio }); }, delete: async () => undefined } as typeof resultStore;
    const held = await env.queue.fetch('pdf-run');
    expect(held).not.toBeNull();
    await expect(handlePdfRun({ ...deps, resultStore: brokenStore }, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 }))
      .rejects.toMatchObject({ code: 'storage_write_failed' });
    const after = await stateOf(jobId);
    expect(after.error_code).toBeNull();
    expect(after.state).not.toBe('failed');
  });

  test('a run logs its start and its end with the job id and a run id, and the status counts its strings, with no document text in the log', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Private sentence', 'Another private one']]));
    const lines: string[] = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stdout.write);
    try {
      await runItem();
    } finally {
      spy.mockRestore();
    }
    const events = lines.join('').split('\n').filter((line) => line.startsWith('{"time"')).map((line) => JSON.parse(line));
    expect(events.map((e) => e.event)).toEqual(['pdf_run_started', 'pdf_run_ended']);
    for (const e of events) expect(e).toMatchObject({ job_id: jobId, run_id: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(events[0].run_id).toBe(events[1].run_id);
    expect(events[1]).toMatchObject({ asked: 2, kept: 0 });
    expect(lines.join('')).not.toContain('Private');
    const status = (await env.admin.query(
      "SELECT count(DISTINCT subject_id) FILTER (WHERE event = 'reserved')::int AS asked, count(DISTINCT subject_id) FILTER (WHERE event = 'settled' AND status = 'success')::int AS answered FROM ledger_events WHERE job_id = $1 AND stage = 'engine'",
      [jobId])).rows[0];
    expect(status).toEqual({ asked: 2, answered: 2 });
  });

  test('a run that starts again after a kill does not repeat the engine call of a string already stored', async () => {
    const input = pdf([['Alpha beta', 'Gamma delta', 'Alpha beta']]);
    const { jobId } = await submit(input);
    // First attempt: the engine translates every string and then hangs (as if the worker was killed mid-run).
    writeFileSync(modeFile, 'hang_after');
    const first = new AbortController();
    const before = engineCalls;
    const held = await env.queue.fetch('pdf-run');
    const attempt = handlePdfRun(deps, client.current, held, first.signal, { pollMs: 100, busyWaitMs: 100 }).catch((e) => e);
    for (let i = 0; i < 100 && engineCalls - before < 2; i++) await sleep(100);
    expect(engineCalls - before).toBe(2); // two distinct strings, one engine call each
    first.abort(new Error('worker killed'));
    expect(await attempt).toBeInstanceOf(Error);
    expect(runRegistry.size()).toBe(0);
    expect((await stateOf(jobId)).state).toBe('running');
    // The same item is delivered again (still held at the same attempt): no engine call is repeated.
    writeFileSync(modeFile, 'normal');
    await handlePdfRun(deps, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    expect(engineCalls - before).toBe(2);
  });

  test('an encrypted, a scanned and a page-less PDF each end the job with their own code and no output', async () => {
    const cases: Array<[Buffer, string]> = [
      [pdf([['Secret text']], '/Encrypt 9 0 R'), 'pdf_encrypted'],
      [pdf([[], []]), 'pdf_scanned'],
      [Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'), 'pdf_corrupt'],
    ];
    for (const [bytes, code] of cases) {
      const { jobId } = await submit(bytes);
      await runItem();
      expect(await stateOf(jobId)).toEqual({ state: 'failed', error_code: code });
      const rows = (await env.admin.query('SELECT output_key FROM documents WHERE job_id = $1', [jobId])).rows;
      expect(rows[0].output_key).toBeNull();
    }
  });

  test('a truncated PDF is refused at the intake with pdf_corrupt', async () => {
    const account = { accountId: randomUUID() };
    await ensureAccount(env.admin, account.accountId);
    await expect(
      intake.intakeFile(account, {
        stream: Readable.from([pdf([['Hello']]).subarray(0, 60)]), declaredName: 'cut.pdf', declaredType: 'application/pdf',
        sourceLanguage: 'en', targetLanguage: 'uk', idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'pdf_corrupt' });
  });

  test('the engine stand-in that exits 0 with no output is a failed job, and a hung child is killed at its deadline by its record', async () => {
    writeFileSync(modeFile, 'no_output');
    const { jobId } = await submit(pdf([['Hello']]));
    await runItem();
    expect(await stateOf(jobId)).toEqual({ state: 'failed', error_code: 'pdf_engine_failed' });

    writeFileSync(modeFile, 'hang');
    const token = `t-${randomUUID()}`;
    const bytes = pdf([['Hello']]);
    const signal = new AbortController().signal;
    expect(await client.current.start({ token, jobId: 'job-a', source: 'en', target: 'uk', bytes, startupS: 1, perPageS: 1, maxPages: 10 }, signal)).toBe('started');
    let status = await client.current.status(token, signal);
    for (let i = 0; i < 60 && status.state === 'running'; i++) { await sleep(100); status = await client.current.status(token, signal); }
    // The child was started: its pid is recorded; after the deadline the run is failed with the timeout code and the pid is gone.
    expect(status).toMatchObject({ state: 'failed', code: 'pdf_engine_timeout' });
    expect(typeof status.pid).toBe('number');
    expect(alive(status.pid as number)).toBe(false);
    await client.current.end(token);
  });

  test('a new run of a job ends the child of its earlier run, and a deleted run leaves no child', async () => {
    writeFileSync(modeFile, 'hang');
    const signal = new AbortController().signal;
    const bytes = pdf([['Hello']]);
    const a = `t-${randomUUID()}`;
    const b = `t-${randomUUID()}`;
    await client.current.start({ token: a, jobId: 'job-b', source: 'en', target: 'uk', bytes, startupS: 60, perPageS: 1, maxPages: 10 }, signal);
    let pidA: number | null = null;
    for (let i = 0; i < 50 && pidA === null; i++) { await sleep(100); pidA = (await client.current.status(a, signal)).pid; }
    expect(pidA).not.toBeNull();
    expect(alive(pidA as number)).toBe(true);
    // Every slot is taken by the first run: the second request waits for it to end.
    expect(await client.current.start({ token: b, jobId: 'job-b', source: 'en', target: 'uk', bytes, startupS: 60, perPageS: 1, maxPages: 10 }, signal)).toBe('started');
    await sleep(500);
    expect(alive(pidA as number)).toBe(false);
    await expect(client.current.status(a, signal)).rejects.toThrow(/does not know/);
    let pidB: number | null = null;
    for (let i = 0; i < 50 && pidB === null; i++) { await sleep(100); pidB = (await client.current.status(b, signal)).pid; }
    expect(alive(pidB as number)).toBe(true);
    await client.current.end(b);
    await sleep(300);
    expect(alive(pidB as number)).toBe(false);
  });

  const outputText = async (jobId: string): Promise<string> => {
    const key = (await env.admin.query('SELECT output_key FROM documents WHERE job_id = $1', [jobId])).rows[0].output_key as string;
    return (await readAll(await resultStore.get(storageKey(key)))).toString('utf8');
  };
  const outputEvent = async (jobId: string) =>
    (await env.admin.query("SELECT payload FROM job_events WHERE job_id = $1 AND kind = 'output_stored'", [jobId])).rows[0]?.payload;

  test('a run in which the translation engine failed is not a result: no output, the job stays running, and the retry translates', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Failing one', 'Failing two']]));
    const held = await env.queue.fetch('pdf-run');
    engineBehavior = 'error';
    try {
      await expect(handlePdfRun(deps, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 })).rejects.toThrow(/(without a translation|could not get answered)/);
    } finally {
      engineBehavior = 'prefix';
    }
    expect((await stateOf(jobId)).state).toBe('running');
    expect((await env.admin.query('SELECT output_key FROM documents WHERE job_id = $1', [jobId])).rows[0].output_key).toBeNull();
    expect(runRegistry.size()).toBe(0);
    await handlePdfRun(deps, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    const text = await outputText(jobId);
    expect(text).toContain(PREFIX + 'Failing one');
    expect(text).toContain(PREFIX + 'Failing two');
  });

  test('a string answered with its source text is asked of the engine once, also when it is asked at once and after a redelivery, and the job says so', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Echo {v0} string', 'Echo {v0} string', 'Echo {v0} string']]));
    const held = await env.queue.fetch('pdf-run');
    const before = engineCalls;
    engineBehavior = 'echo';
    try {
      // First attempt: translated (refused), then the process hangs and the worker "dies".
      writeFileSync(modeFile, 'hang_after');
      const first = new AbortController();
      const attempt = handlePdfRun(deps, client.current, held, first.signal, { pollMs: 100, busyWaitMs: 100 }).catch((e) => e);
      for (let i = 0; i < 100 && engineCalls - before < 1; i++) await sleep(100);
      await sleep(1000); // the other two asks of the same string are served
      first.abort(new Error('worker killed'));
      expect(await attempt).toBeInstanceOf(Error);
      expect(engineCalls - before).toBe(1);
      writeFileSync(modeFile, 'normal');
      await handlePdfRun(deps, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
    } finally {
      engineBehavior = 'prefix';
      writeFileSync(modeFile, 'normal');
    }
    expect(engineCalls - before).toBe(1);
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    expect(await outputText(jobId)).toContain('Echo {v0} string');
    expect(await outputEvent(jobId)).toMatchObject({ format: 'pdf', kept_source: 1 });
    expect((await env.admin.query('SELECT low_confidence, low_confidence_count FROM jobs WHERE id = $1', [jobId])).rows[0]).toEqual({ low_confidence: true, low_confidence_count: 1 });
  });

  test('an accepted translation whose memo entry is gone is translated again after a redelivery, never answered with its source text', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Memo lost one', 'Memo lost two']]));
    const held = await env.queue.fetch('pdf-run');
    writeFileSync(modeFile, 'hang_after');
    const first = new AbortController();
    const attempt = handlePdfRun(deps, client.current, held, first.signal, { pollMs: 100, busyWaitMs: 100 }).catch((e) => e);
    const before = engineCalls;
    for (let i = 0; i < 100 && engineCalls - before < 2; i++) await sleep(100);
    await sleep(500);
    first.abort(new Error('worker killed'));
    expect(await attempt).toBeInstanceOf(Error);
    await env.admin.query('DELETE FROM translation_memo');
    writeFileSync(modeFile, 'normal');
    await handlePdfRun(deps, client.current, held, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    const text = await outputText(jobId);
    expect(text).toContain(PREFIX + 'Memo lost one');
    expect(text).toContain(PREFIX + 'Memo lost two');
    expect(await outputEvent(jobId)).toMatchObject({ kept_source: 0 });
  });

  test('the low-confidence flag of a PDF follows the configured share of distinct strings, as on the Markdown path', async () => {
    writeFileSync(modeFile, 'normal');
    engineBehavior = 'echo';
    let jobId: string;
    try {
      // One of six distinct strings is kept in the source language: 1/6 is below the share of 0.2.
      jobId = (await submit(pdf([['Share one', 'Share two', 'Share three', 'Share four', 'Share five', 'Share {v0} six']]))).jobId;
      await runItem();
    } finally {
      engineBehavior = 'prefix';
    }
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    expect(await outputEvent(jobId)).toMatchObject({ kept_source: 1 });
    expect((await env.admin.query('SELECT low_confidence, low_confidence_count FROM jobs WHERE id = $1', [jobId])).rows[0]).toEqual({ low_confidence: false, low_confidence_count: 1 });
  });

  test('a PDF job records which strings it kept, with their source text, and the count is the length of that list; the log holds no text of them', async () => {
    writeFileSync(modeFile, 'normal');
    engineBehavior = 'echo';
    const lines: string[] = [];
    let jobId: string;
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stdout.write);
    try {
      jobId = (await submit(pdf([['Listed one', 'Listed {v0} kept', 'Listed {v1} also kept']]))).jobId;
      await runItem();
    } finally {
      spy.mockRestore();
      engineBehavior = 'prefix';
    }
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    const row = (await env.admin.query(
      'SELECT j.low_confidence_count AS count, d.kept_source AS kept FROM jobs j JOIN documents d ON d.job_id = j.id WHERE j.id = $1', [jobId])).rows[0];
    expect(row.kept.omitted).toBe(0);
    expect(row.kept.items.map((item: { text: string }) => item.text).sort()).toEqual(['Listed {v0} kept', 'Listed {v1} also kept']);
    expect(row.kept.items.every((item: { truncated: boolean }) => item.truncated === false)).toBe(true);
    expect(row.count).toBe(row.kept.items.length + row.kept.omitted);
    expect(await outputEvent(jobId)).toMatchObject({ kept_source: row.count });
    expect(JSON.stringify(await outputEvent(jobId))).not.toContain('Listed');
    expect(lines.join('')).not.toContain('Listed');
  });

  test('a kept string holding a NUL character does not fail the job at its last write: the job succeeds and lists it', async () => {
    // A string of the PDF carries a 0x00 byte (a broken font map gives one). Without the list of kept strings the job
    // succeeded: the source text of a kept string is stored nowhere. The list must not turn that into a failed write.
    writeFileSync(modeFile, 'normal');
    engineBehavior = 'echo';
    let jobId: string;
    try {
      jobId = (await submit(pdf([['Nul\u0000byte {v0} kept']]))).jobId;
      await runItem();
    } finally {
      engineBehavior = 'prefix';
    }
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    const row = (await env.admin.query(
      'SELECT j.low_confidence_count AS count, d.kept_source AS kept FROM jobs j JOIN documents d ON d.job_id = j.id WHERE j.id = $1', [jobId])).rows[0];
    expect(row.count).toBe(1);
    expect(row.kept.items.length + row.kept.omitted).toBe(row.count);
  });

  test('a translated string holding a NUL character is stored in the memo and the job succeeds', async () => {
    // The other text column the PDF path writes from a string: the memo entry of an accepted translation.
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Translated nul\u0000byte string']]));
    await runItem();
    expect(await stateOf(jobId)).toEqual({ state: 'succeeded', error_code: null });
    expect((await env.admin.query('SELECT low_confidence_count AS count FROM jobs WHERE id = $1', [jobId])).rows[0].count).toBe(0);
  });

  test('a string the bridge could not answer stays counted on its run, also when another occurrence of the same text is answered later', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Counted']]));
    const held = await env.queue.fetch('pdf-run');
    const entry = newRun({ held, jobId, source: 'en', target: 'uk' });
    const token = `bridge-${randomUUID()}`;
    runRegistry.add(token, entry);
    try {
      engineBehavior = 'error';
      expect(await bridgeTranslate(deps, token, 'Same paragraph', AbortSignal.timeout(20_000))).toMatchObject({ status: 502 });
      engineBehavior = 'prefix';
      expect(await bridgeTranslate(deps, token, 'Same paragraph', AbortSignal.timeout(20_000))).toMatchObject({ status: 200 });
      expect([...entry.unresolved]).toEqual(['Same paragraph']);
    } finally {
      engineBehavior = 'prefix';
      runRegistry.remove(token);
    }
  });

  test('an answer equal to its source sentence is not a translation: it is kept and counted, a one-word name stays accepted', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['Counted']]));
    const held = await env.queue.fetch('pdf-run');
    const entry = newRun({ held, jobId, source: 'en', target: 'uk' });
    const token = `bridge-${randomUUID()}`;
    runRegistry.add(token, entry);
    try {
      engineBehavior = 'same';
      const sentence = 'The queue holds jobs until a worker is free.';
      expect(await bridgeTranslate(deps, token, sentence, AbortSignal.timeout(20_000))).toEqual({ status: 200, text: sentence });
      expect([...entry.retained]).toEqual([sentence]);
      expect(await bridgeTranslate(deps, token, 'Quill', AbortSignal.timeout(20_000))).toMatchObject({ status: 200 });
      expect([...entry.retained]).toEqual([sentence]);
    } finally {
      engineBehavior = 'prefix';
      runRegistry.remove(token);
    }
  });

  describe('a translator command that died before it recorded its call', () => {
    const confidenceOf = async (jobId: string) => (await env.admin.query('SELECT state, low_confidence, low_confidence_count FROM jobs WHERE id = $1', [jobId])).rows[0];
    const lines = ['Charge the pack', 'Wear the helmet', 'Check the tyres', 'Read the manual', 'Keep the plug dry', 'Stop on red light'];
    afterEach(() => { writeFileSync(modeFile, 'normal'); engineBehavior = 'prefix'; });

    test('for one string of six: the result says that one part stayed in the source language', async () => {
      writeFileSync(modeFile, 'lose_first_command');
      const { jobId } = await submit(pdf([lines]));
      await runItem();
      expect(await confidenceOf(jobId)).toEqual({ state: 'succeeded', low_confidence: false, low_confidence_count: 1 });
      expect(await outputText(jobId)).toContain('(Charge the pack)');
      expect(await outputEvent(jobId)).toMatchObject({ kept_source: 1, parts_total: 6, parts_answered: 5, flagged_not_sent: 0, flagged_not_sent_reasons: {} });
    });

    test('for every string: the run is no result, and the item delivered again translates the document', async () => {
      writeFileSync(modeFile, 'lose_every_command');
      const { jobId } = await submit(pdf([['Fresh words here', 'Other words there']]));
      const held = await env.queue.fetch('pdf-run');
      await expect(handlePdfRun(deps, client.current, held!, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 })).rejects.toThrow(/asked the bridge for no string/);
      expect((await stateOf(jobId)).state).toBe('running');
      expect((await env.admin.query('SELECT output_key FROM documents WHERE job_id = $1', [jobId])).rows[0].output_key).toBeNull();
      writeFileSync(modeFile, 'normal');
      await handlePdfRun(deps, client.current, held!, new AbortController().signal, { pollMs: 100, busyWaitMs: 100 });
      expect(await confidenceOf(jobId)).toEqual({ state: 'succeeded', low_confidence: false, low_confidence_count: 0 });
    });

    test('short strings that the translation engine hands back unchanged are reported, a single name is not', async () => {
      engineBehavior = 'same';
      const short = await submit(pdf([['Safety notes', 'Low power', 'Full power']]));
      await runItem();
      expect(await confidenceOf(short.jobId)).toEqual({ state: 'succeeded', low_confidence: true, low_confidence_count: 3 });
      const name = await submit(pdf([['Quillon']]));
      await runItem();
      expect(await confidenceOf(name.jobId)).toEqual({ state: 'succeeded', low_confidence: false, low_confidence_count: 0 });
    });
  });

  test('a PDF with more pages than the limit the job was accepted under ends the job with pdf_too_many_pages', async () => {
    writeFileSync(modeFile, 'normal');
    const { jobId } = await submit(pdf([['One'], ['Two']]));
    await env.admin.query('UPDATE job_limits SET max_pdf_pages = 1 WHERE job_id = $1', [jobId]);
    await runItem();
    expect(await stateOf(jobId)).toEqual({ state: 'failed', error_code: 'pdf_too_many_pages' });
  });

  test('the bridge refuses a call with no token and with an unknown token, and writes nothing', async () => {
    const calls = engineCalls;
    expect(await bridgeTranslate(deps, undefined, 'Hello', AbortSignal.timeout(5000))).toMatchObject({ status: 401 });
    expect(await bridgeTranslate(deps, 'no-such-token', 'Hello', AbortSignal.timeout(5000))).toMatchObject({ status: 401 });
    expect(engineCalls).toBe(calls);
  });
});
