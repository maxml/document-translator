import { createEngineAdapter } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine, StubEngine } from './testing/stub-engine';

// The worker tells an engine that is away from an engine that is up and failed on one text by what this error carries.
describe('an unavailable engine says whether it answered, and with which status', () => {
  let stub: StubEngine;
  beforeEach(async () => { stub = await startStubEngine(); });
  afterEach(async () => { await stub.close(); });

  it.each([
    ['a dropped connection', { destroy: true }, undefined],
    ['503', { status: 503, json: {} }, 503],
    ['500', { status: 500, json: {} }, 500],
  ])('%s', async (_name, answer, httpStatus) => {
    stub.on('POST /translate', answer);
    const adapter = createEngineAdapter({
      baseUrl: stub.url, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: 1000, retries: 1,
    });
    const error = await adapter
      .translate({ text: 'Hello 2', format: 'text', source: 'en', target: 'uk', requestId: 'r1' }, new AbortController().signal)
      .catch((e: unknown) => e as { name: string; code: string; httpStatus?: number });
    expect(error).toMatchObject({ name: 'EngineError', code: 'engine_unavailable' });
    expect((error as { httpStatus?: number }).httpStatus).toBe(httpStatus);
  });
});
