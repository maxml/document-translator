import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createEngineAdapter, EngineError } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, DEFAULT_SPEC_VERSION, startStubEngine, StubEngine } from './testing/stub-engine';

// What the adapter asks of the engine: each answer of `GET /spec` costs the engine about three times the one before in
// the same process (measured: 0.06 s for the sixth, 51 s for the twelfth), and a request the adapter gives up keeps
// running in the engine.

const EN = { code: 'en', name: 'English', targets: ['uk'] };
const UK = { code: 'uk', name: 'Ukrainian', targets: ['en'] };
const FR = { code: 'fr', name: 'French', targets: ['en'] };

const make = (baseUrl: string, extra: object = {}) =>
  createEngineAdapter({ baseUrl, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: 2000, retries: 1, ...extra });

const ask = (adapter: ReturnType<typeof make>, signal = new AbortController().signal) =>
  adapter.translate({ text: 'Hello 2', format: 'text', source: 'en', target: 'uk', requestId: 'r' }, signal);

const failureOf = (promise: Promise<unknown>): Promise<EngineError> =>
  promise.then(() => { throw new Error('the call did not fail'); }, (error: EngineError) => error);

describe('the software version is read once, not once per translation', () => {
  let stub: StubEngine;
  beforeEach(async () => { stub = await startStubEngine(); });
  afterEach(async () => { await stub.close(); });

  it('30 translations, the first ten of them at once, read GET /spec one time', async () => {
    const adapter = make(stub.url);
    const results = await Promise.all(Array.from({ length: 10 }, () => ask(adapter)));
    for (let i = 0; i < 20; i += 1) results.push(await ask(adapter));
    expect(stub.count('/translate')).toBe(30);
    expect(stub.count('/spec')).toBe(1);
    for (const result of results) expect(result).toMatchObject({ engineVersion: expect.stringContaining(DEFAULT_SPEC_VERSION) });
  });

  it('a failed read is not remembered: the next translation reads it again', async () => {
    stub.on('GET /spec', [{ status: 200, json: {} }, { status: 200, json: { info: { version: '1.10.0' } } }]);
    const adapter = make(stub.url);
    expect((await failureOf(ask(adapter))).code).toBe('engine_bad_output');
    expect(await ask(adapter)).toMatchObject({ engineVersion: expect.stringContaining('1.10.0') });
    expect(stub.count('/spec')).toBe(2);
  });

  it('a changed language list is another engine: its version is read again', async () => {
    const adapter = make(stub.url);
    stub.setLanguages([EN, UK]);
    await ask(adapter);
    stub.setLanguages([EN, UK, FR]);
    stub.setSpecVersion('1.11.0');
    expect(await ask(adapter)).toMatchObject({ engineVersion: expect.stringContaining('1.11.0') });
    expect(stub.count('/spec')).toBe(2);
  });

  it('a caller that goes away while the version is read does not end the read for the others', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const seen: string[] = [];
    const { url, server } = await serve(async (path) => {
      seen.push(path);
      if (path === '/spec') await held;
      return answerOf(path);
    });
    try {
      const adapter = make(url);
      const leaving = new AbortController();
      const first = failureOf(ask(adapter, leaving.signal));
      while (!seen.includes('/spec')) await sleep(5);
      const second = ask(adapter);
      leaving.abort();
      expect((await first).code).toBe('aborted');
      release();
      expect(await second).toMatchObject({ engineVersion: expect.stringContaining('1.10.0') });
      expect(seen.filter((path) => path === '/spec')).toHaveLength(1);
    } finally {
      await stop(server);
    }
  });
});

describe('a text is sent only while the engine can still end its work before the call ends', () => {
  it('a translate request that fails late is not sent a second time', async () => {
    const seen: string[] = [];
    const { url, server } = await serve(async (path) => {
      seen.push(path);
      if (path === '/translate') { await sleep(400); return undefined; }
      return answerOf(path);
    });
    try {
      const error = await failureOf(ask(make(url, { startWindowMs: 300 })));
      expect(error.code).toBe('engine_unavailable');
      expect(seen.filter((path) => path === '/translate')).toHaveLength(1);
    } finally {
      await stop(server);
    }
  });

  it('slow reads of the language list and the version do not use up the window of the text', async () => {
    const seen: string[] = [];
    const { url, server } = await serve(async (path) => {
      seen.push(path);
      if (path === '/languages') await sleep(400);
      return answerOf(path);
    });
    try {
      expect(await ask(make(url, { startWindowMs: 300 }))).toMatchObject({ text: 'uk: Hello 2' });
      expect(seen.filter((path) => path === '/translate')).toHaveLength(1);
    } finally {
      await stop(server);
    }
  });

  it('a text whose turn comes after the latest start is not sent at all, and the call says the engine was too slow', async () => {
    const seen: string[] = [];
    const { url, server } = await serve(async (path) => {
      seen.push(path);
      if (path === '/languages') await sleep(400);
      return answerOf(path);
    });
    try {
      const error = await failureOf(ask(make(url, { startWindowMs: 300, latestStartMs: 300 })));
      expect(error.code).toBe('engine_timeout');
      expect(seen).not.toContain('/translate');
    } finally {
      await stop(server);
    }
  });

  it('a translate request that fails inside the window is sent again', async () => {
    const stub = await startStubEngine();
    try {
      stub.on('POST /translate', [{ destroy: true }, { status: 200, json: { translatedText: 'uk: Hello 2' } }]);
      expect(await ask(make(stub.url, { startWindowMs: 1500 }))).toMatchObject({ text: 'uk: Hello 2' });
      expect(stub.count('/translate')).toBe(2);
    } finally {
      await stub.close();
    }
  });

  it('all the requests of one call share one timeout, retries included', async () => {
    const { url, server } = await serve(async (path) => {
      await sleep(path === '/translate' ? 5000 : 300);
      return answerOf(path);
    });
    try {
      const started = Date.now();
      const error = await failureOf(ask(make(url, { timeoutMs: 1000 })));
      expect(error.code).toBe('engine_timeout');
      expect(Date.now() - started).toBeLessThan(1300);
    } finally {
      await stop(server);
    }
  });

  it.each([-1, Number.NaN, 2001])('refuses the start window %p', (startWindowMs) => {
    expect(() => make('http://127.0.0.1:1', { startWindowMs })).toThrow(/startWindowMs/);
  });

  it.each([-1, Number.NaN, 2001])('refuses the latest start %p', (latestStartMs) => {
    expect(() => make('http://127.0.0.1:1', { latestStartMs })).toThrow(/latestStartMs/);
  });
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function answerOf(path: string): unknown {
  if (path === '/languages') return [EN, UK];
  if (path === '/spec') return { info: { version: '1.10.0' } };
  return { translatedText: 'uk: Hello 2' };
}

/** An engine whose answer may take a while; `undefined` drops the connection. */
async function serve(reply: (path: string) => Promise<unknown>): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      void reply(req.url ?? '/').then((json) => {
        if (json === undefined) { res.destroy(); return; }
        const text = JSON.stringify(json);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), Connection: 'close' });
        res.end(text);
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}
