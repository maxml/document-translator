// Hostile review, round 1: each describe block is one finding and is red on 67ef815.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import answers from './fixtures/answers.json';
import { loadDeadlines } from '../../config/src/deadlines/index';
import { createEngineAdapter } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from './testing/stub-engine';
import type { StubEngine } from './testing/stub-engine';

type Loose = Record<string, unknown>;
// Code points of the Ukrainian greeting "Dobryi ranok" (Cyrillic, with a space between the words).
const CYRILLIC_GREETING = [
  0x414, 0x43e, 0x431, 0x440, 0x438, 0x439, 0x20, 0x440, 0x430, 0x43d, 0x43e, 0x43a,
];
const fresh = (): AbortSignal => new AbortController().signal;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const GARBAGE = answers.translations.find((t) => t.answer.startsWith('English, '))?.answer as string;

describe('R1-1 the recorded garbage answer is refused on a line without numbers, addresses or placeholders', () => {
  let stub: StubEngine;
  afterEach(async () => stub.close());

  it('refuses "English, <uk endonym>, <fr endonym>.." for a plain English source', async () => {
    stub = await startStubEngine();
    stub.setLanguages(answers.languages);
    const deadlines = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
    const adapter = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: 1000,
      retries: deadlines.ENGINE_RETRIES,
    });
    stub.on('POST /translate', { status: 200, json: { translatedText: GARBAGE } });
    const result = (await adapter.translate(
      { text: 'Attention Is All You Need', format: 'text', source: 'en', target: 'uk', requestId: 'r' },
      fresh(),
    )) as unknown as Loose;
    expect(result.status).toBe('answer_refused');
    expect('text' in result).toBe(false);
  });
});

describe('R1-2 markup digits in an html source do not make a garbage answer pass', () => {
  let stub: StubEngine;
  afterEach(async () => stub.close());

  it('refuses the recorded garbage wrapped in the same h2 tag the source has', async () => {
    stub = await startStubEngine();
    stub.setLanguages(answers.languages);
    const adapter = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: 1000,
      retries: 1,
    });
    // The engine keeps tags in html mode; the only digit the answer shares is the one in "h2".
    stub.on('POST /translate', { status: 200, json: { translatedText: `<h2>${GARBAGE}</h2>` } });
    const result = (await adapter.translate(
      { text: '<h2>Google Research llion@google.com</h2>', format: 'html', source: 'en', target: 'uk', requestId: 'r' },
      fresh(),
    )) as unknown as Loose;
    expect(result.status).toBe('answer_refused');
    expect('text' in result).toBe(false);
  });
});

describe('R1-3 health is probed at most once per thirty seconds when callers give up early', () => {
  let stub: StubEngine;
  afterEach(async () => stub.close());

  it('sends one probe to a hung engine for five callers whose signals end after 50 ms, same clock', async () => {
    stub = await startStubEngine();
    stub.on('GET /health', { hang: true });
    const adapter = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: 2000,
      retries: 1,
      now: () => 1_000_000,
    });
    for (let i = 0; i < 5; i += 1) {
      const controller = new AbortController();
      const pending = adapter.health(controller.signal).catch(() => undefined);
      await sleep(50);
      controller.abort();
      await pending;
      await sleep(20);
    }
    expect(stub.count('/health')).toBe(1);
  });
});

describe('R1-4 one translate call stays inside the engine call budget of the deadlines module', () => {
  it('finishes within engineCallNs when every request is slow but under the per-request timeout', async () => {
    const d = loadDeadlines({ ENGINE_TIMEOUT_S: '0.3', ENGINE_RETRIES: '1', ENGINE_BACKOFF_S: '0.001' });
    const timeoutMs = Math.round(d.base.ENGINE_TIMEOUT_S * 1000);
    const budgetMs = d.engineCallNs / 1e6;
    const seen = new Map<string, number>();
    const server = createServer((req, res) => {
      const key = `${req.method} ${req.url}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      req.resume();
      req.on('end', () => {
        // First attempt of every request: 503 after 250 ms. Second attempt: the answer after 250 ms.
        setTimeout(() => {
          let status = 200;
          let body: unknown;
          if (n === 1) {
            status = 503;
            body = {};
          } else if (req.url === '/languages') body = answers.languages;
          else if (req.url === '/spec') body = { info: { version: '1.10.0' } };
          // "Dobryi ranok" in Cyrillic, built from code points so the source stays Latin script.
          else body = { translatedText: String.fromCodePoint(...CYRILLIC_GREETING) };
          const text = JSON.stringify(body);
          res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Connection: 'close' });
          res.end(text);
        }, 250);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const adapter = createEngineAdapter({
        baseUrl: `http://127.0.0.1:${port}`,
        imageDigest: DEFAULT_DIGEST,
        modelsChecksum: DEFAULT_MODELS_CHECKSUM,
        timeoutMs,
        retries: d.base.ENGINE_RETRIES,
      });
      const t0 = Date.now();
      await adapter
        .translate({ text: 'Good morning', format: 'text', source: 'en', target: 'uk', requestId: 'r' }, fresh())
        .catch((e: unknown) => e);
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeLessThanOrEqual(budgetMs + 100);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
