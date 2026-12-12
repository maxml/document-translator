import { randomUUID } from 'node:crypto';
import { startRealFixture, README, type RealFixture } from './test/real-fixture';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from '../../../../packages/engine/src/testing/stub-engine';
import { startThresholds } from '../../../../packages/accepted-translation/src';
import { createEngineAdapter } from '../../../../packages/engine/src';
import { createMemo } from '../../../../packages/memo/src';
import { createFileStore } from '../../../../packages/storage/src';
import { makeRoot, roomyOptions } from '../../../../packages/storage/testing';
import { handleFinalize, handlePrepare, handleUnit, registerTranslateStages } from '../../../../packages/translate/src';

/** A Cyrillic word the stand-in puts in front of every answer, so the check sees a translated text. */
const PREFIX = String.fromCodePoint(0x43f, 0x435, 0x440, 0x435, 0x43a, 0x43b, 0x430, 0x434) + ': ';

async function startFakeEngineForTest() {
  const stub = await startStubEngine();
  stub.on('POST /translate', (request: any) => ({
    status: 200,
    json: { translatedText: PREFIX + String((request.body as any).q) },
  }));
  return { url: stub.url, digest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, prefix: PREFIX, stop: () => stub.close() };
}

// The whole road of one file through the real parts: upload through the route, the translation handlers of the worker
// in this process on a stand-in engine, and the download route answering with the translated bytes.
describe('the download route over the real intake and the real translation handlers', () => {
  let s: RealFixture;
  let engineStub: Awaited<ReturnType<typeof startFakeEngineForTest>>;

  beforeAll(async () => {
    s = await startRealFixture();
    engineStub = await startFakeEngineForTest();
  });
  afterAll(async () => {
    await engineStub?.stop();
    await s?.stop();
  });

  const get = (path: string) => fetch(`${s.base}${path}`, { headers: { cookie: `dt_user_session=${s.cookie}` } });

  test('a README is uploaded, translated by the handlers and downloaded as the translated file', async () => {
    const res = await s.post({ name: 'README.md', content: README }, randomUUID(), { targetLanguage: 'uk', sourceLanguage: 'en' });
    expect(res.status).toBe(202);
    const jobId = res.json.id as string;

    const early = await get(`/jobs/${jobId}/output`);
    expect(early.status).toBe(409);
    expect((await early.json()).code).toBe('output_not_ready');

    startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
    const deps = registerTranslateStages({
      db: s.env.app,
      queue: s.env.queue,
      memo: createMemo({ db: s.env.app, leaseMs: 30_000, pollIntervalMs: 100 }),
      engine: createEngineAdapter({ baseUrl: engineStub.url, imageDigest: engineStub.digest, modelsChecksum: engineStub.modelsChecksum, timeoutMs: 5000, retries: 0 }),
      store: s.store,
      resultStore: await createFileStore(roomyOptions(await makeRoot())),
      deadlines: s.env.deadlines,
      identity: { engineId: 'libretranslate', imageDigest: engineStub.digest, modelVersion: 'libretranslate test' },
      capMicros: 1_000_000,
      lowConfidenceShare: 0.2,
    });
    for (const kind of ['prepare', 'unit', 'finalize'] as const) {
      for (;;) {
        const held = await s.env.queue.fetch(kind);
        if (held === null) break;
        if (kind === 'prepare') await handlePrepare(deps, held);
        else if (kind === 'unit') await handleUnit(deps, held, new AbortController().signal);
        else await handleFinalize(deps, held);
      }
    }

    const status = await get(`/jobs/${jobId}`);
    expect((await status.json()).state).toBe('succeeded');

    const output = await get(`/jobs/${jobId}/output`);
    expect(output.status).toBe(200);
    expect(output.headers.get('content-disposition')).toContain('translated-uk.md');
    const text = await output.text();
    expect(text).toContain(engineStub.prefix + 'Tidy Tray');
    expect(text).toContain('npm install --global tidy-tray');
    expect(text).toContain('https://example.test/docs/config');

    const other = await get(`/jobs/${randomUUID()}/output`);
    expect(other.status).toBe(404);
    const odd = await get(`/jobs/${jobId}/output?as=pdf`);
    expect(odd.status).toBe(422);
  });
});
