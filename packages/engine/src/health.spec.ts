import { loadDeadlines } from '../../config/src/deadlines/index';
import { createEngineAdapter, EngineError } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine, type StubEngine } from './testing/stub-engine';

// The ticket states that the engine is probed at most once per 30 seconds.
const WINDOW_MS = 30_000;
const START = 1_000_000;

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '0.3' }).base;
const args = {
  imageDigest: DEFAULT_DIGEST,
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const fresh = (): AbortSignal => new AbortController().signal;

describe('health is probed at most once per thirty seconds', () => {
  let stub: StubEngine;
  let adapter: ReturnType<typeof createEngineAdapter>;
  let clock = START;
  const now = (): number => clock;

  // Asks for health n times with fresh signals and returns the statuses.
  const ask = async (n = 1): Promise<string[]> => {
    const out: string[] = [];
    for (let i = 0; i < n; i += 1) out.push((await adapter.health(fresh())).status);
    return out;
  };

  beforeEach(async () => {
    clock = START;
    stub = await startStubEngine();
    adapter = createEngineAdapter({ baseUrl: stub.url, ...args, now });
  });

  afterEach(async () => {
    await stub.close();
  });

  it('probes a healthy engine once however often it is asked', async () => {
    expect(await ask()).toEqual(['up']);
    expect(await ask(20)).toEqual(Array(20).fill('up'));
    expect(stub.count('/health')).toBe(1);
  });

  it('keeps the window open until exactly WINDOW_MS has passed', async () => {
    await ask();
    clock = START + WINDOW_MS - 1;
    await ask();
    expect(stub.count('/health')).toBe(1);
    clock = START + WINDOW_MS;
    await ask();
    expect(stub.count('/health')).toBe(2);
    await ask(5);
    expect(stub.count('/health')).toBe(2);
  });

  it('probes a dead engine once per window', async () => {
    stub.on('GET /health', { destroy: true });
    const answers = await ask(10);
    expect(answers.filter((s) => s === 'down' || s === 'degraded')).toHaveLength(10);
    expect(stub.count('/health')).toBe(1);
  });

  it('probes an engine answering 503 once per window', async () => {
    stub.on('GET /health', { status: 503, json: {} });
    expect(await ask(10)).not.toContain('up');
    expect(stub.count('/health')).toBe(1);
  });

  it('settles a slow engine within the timeout and reuses the result', async () => {
    stub.on('GET /health', { hang: true });
    const t0 = Date.now();
    const [first] = await ask();
    expect(Date.now() - t0).toBeLessThan(args.timeoutMs + 700);
    expect(['down', 'degraded']).toContain(first);
    const t1 = Date.now();
    expect(await ask()).toEqual([first]);
    expect(Date.now() - t1).toBeLessThan(100);
    expect(stub.count('/health')).toBe(1);
  });

  it('recovers after the window passes', async () => {
    stub.on('GET /health', [
      { status: 503, json: {} },
      { status: 200, json: { status: 'ok' } },
    ]);
    expect(await ask()).not.toContain('up');
    expect(await ask()).not.toContain('up');
    expect(stub.count('/health')).toBe(1);
    clock += WINDOW_MS;
    expect(await ask()).toEqual(['up']);
    expect(stub.count('/health')).toBe(2);
  });

  it('does not report up for a 200 with an error status body', async () => {
    stub.on('GET /health', { status: 200, json: { status: 'error' } });
    expect(await ask()).not.toContain('up');
  });

  it('does not report up for a 200 with a plain text body', async () => {
    stub.on('GET /health', { status: 200, body: 'ok-ish' });
    expect(await ask()).not.toContain('up');
  });

  it('rejects a call without a signal and sends no probe', async () => {
    await expect((async () => (adapter.health as any)())()).rejects.toBeTruthy();
    expect(stub.count('/health')).toBe(0);
  });

  // Decision R1-3: one shared probe per window. A caller's abort ends only that caller's wait; it neither
  // poisons the shared result nor forces a fresh probe.
  it('rejects the aborted caller with code aborted and gives the next caller the shared probe result', async () => {
    stub.on('GET /health', { hang: true });
    const controller = new AbortController();
    const pending = adapter.health(controller.signal).catch((e: unknown) => e);
    await sleep(50);
    const t0 = Date.now();
    controller.abort();
    const error = (await pending) as EngineError;
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(error).toBeInstanceOf(EngineError);
    expect(error.code).toBe('aborted');
    // The engine never answers, so the shared probe ends on its own timeout with a real status.
    const next = await adapter.health(fresh());
    expect(['degraded', 'down']).toContain(next.status);
    expect(await ask()).toEqual([next.status]);
    expect(stub.count('/health')).toBe(1);
  });
});
