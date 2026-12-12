import { createServer } from 'node:http';
import type { RequestListener, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { EngineOutageError } from '../runtime/outage';
import { createPdfEngineClient, RunLostError } from './client';
import type { PdfEngineClient, RunStatus } from './client';
import { noteOutages, withOutages } from './outage';

const ITEM = 'item-1';
const live = (): AbortSignal => new AbortController().signal;
const engineError = (code: string, httpStatus?: number): Error =>
  Object.assign(new Error(code), { name: 'EngineError', code, ...(httpStatus === undefined ? {} : { httpStatus }) });

/** The engine as the bridge sees it, failing every string with `error`. */
function engineThatFails(error: Error) {
  return noteOutages({ translate: async () => { throw error; } } as any);
}
const ask = (engine: any, requestId = ITEM): Promise<unknown> =>
  engine.translate({ text: 'Hello', format: 'text', source: 'en', target: 'uk', requestId }, live()).catch((e: unknown) => e);

const clientWith = (status: Partial<RunStatus>): PdfEngineClient => ({
  start: async () => 'started',
  status: async () => ({ state: 'failed', code: null, pages: 1, pid: 1, ...status }),
  output: async () => Buffer.from(''),
  end: async () => undefined,
});

describe('a PDF run whose strings met a translation engine that was away', () => {
  test('a run that ends with strings without an answer is an outage of the translation engine', async () => {
    const engine = engineThatFails(engineError('engine_unavailable'));
    const ended = withOutages(ITEM, clientWith({}), live(), async () => {
      await ask(engine);
      throw new Error('the run left 1 string(s) without a translation');
    });
    await expect(ended).rejects.toMatchObject({ name: 'EngineOutageError', code: 'engine_unavailable' });
  });

  test.each(['pdf_engine_timeout', 'pdf_engine_failed', 'pdf_output_invalid', 'pdf_translator_failed'])(
    'the end "%s" of such a run never reaches the handler, which would fail the job for it', async (code) => {
      const engine = engineThatFails(engineError('engine_timeout'));
      let seen: unknown = 'nothing';
      const ended = withOutages(ITEM, clientWith({ code }), live(), async (client) => {
        await ask(engine);
        seen = await client.status('t', live());
      });
      await expect(ended).rejects.toMatchObject({ code: 'engine_unavailable' });
      expect(seen).toBe('nothing');
    });

  test.each(['pdf_corrupt', 'pdf_encrypted', 'pdf_scanned', 'pdf_too_many_pages'])('a verdict on the document (%s) stays a verdict', async (code) => {
    const engine = engineThatFails(engineError('engine_unavailable'));
    await withOutages(ITEM, clientWith({ code }), live(), async (client) => {
      await ask(engine);
      expect((await client.status('t', live())).code).toBe(code);
    });
  });
});

describe('an engine that is lost while it works on a PDF', () => {
  const started = { token: 't' } as never;
  const gone = (): EngineOutageError => new EngineOutageError('pdf_engine_unavailable', 'gone');

  test('a PDF engine that took the run and is then gone was lost at work; one that never took it was away', async () => {
    const client: PdfEngineClient = { ...clientWith({}), status: async () => { throw gone(); }, output: async () => { throw new RunLostError('t'); } };
    const lost = { code: 'pdf_engine_unavailable', lostAtWork: true };
    await expect(withOutages(ITEM, client, live(), async (c) => { await c.start(started, live()); await c.status('t', live()); })).rejects.toMatchObject(lost);
    await expect(withOutages(ITEM, client, live(), async (c) => { await c.output('t', live()); })).rejects.toMatchObject(lost);
    const away: PdfEngineClient = { ...client, start: async () => { throw gone(); } };
    await expect(withOutages(ITEM, away, live(), async (c) => { await c.start(started, live()); })).rejects.toMatchObject({ lostAtWork: false });
  });

  test('the translation engine lost on a string that was alone counts; one that was away does not', async () => {
    const attempt = async (error: Error): Promise<unknown> =>
      withOutages(ITEM, clientWith({}), live(), async () => { await ask(engineThatFails(error)); throw new Error('strings left'); }).catch((e: unknown) => e);
    const lost = Object.assign(engineError('engine_unavailable'), { lostAtWork: true });
    expect(await attempt(lost)).toMatchObject({ code: 'engine_unavailable', lostAtWork: true });
    expect(await attempt(engineError('engine_unavailable'))).toMatchObject({ code: 'engine_unavailable', lostAtWork: false });
  });

  test('a string that breaks the engine is found among innocent ones: only its own item is blamed, from the second attempt on', async () => {
    let up = true;
    const crash: Array<() => void> = [];
    const engine = noteOutages({
      translate: async ({ text }: { text: string }) => {
        if (!up) throw engineError('engine_unavailable');
        await new Promise<void>((resolve, reject) => {
          const lost = (): void => reject(Object.assign(engineError('engine_unavailable'), { lostAtWork: true }));
          crash.push(lost);
          setTimeout(() => { if (text === 'bad') { up = false; crash.splice(0).forEach((end) => end()); } }, 10);
          if (text !== 'bad') setTimeout(resolve, 20);
        });
        return { text: `ok ${text}` };
      },
    } as any);
    const say = (itemId: string, text: string): Promise<unknown> =>
      engine.translate({ text, format: 'text', source: 'en', target: 'uk', requestId: itemId }, live()).catch((e: unknown) => e);
    const run = (itemId: string, texts: string[]): Promise<unknown> =>
      withOutages(itemId, clientWith({}), live(), async () => {
        const answers = await Promise.all(texts.map((text) => say(itemId, text)));
        if (answers.some((answer) => answer instanceof Error)) throw new Error('strings left');
      }).then(() => 'done', (error: unknown) => (error as EngineOutageError).lostAtWork);

    const blamed: unknown[][] = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      up = true;
      crash.length = 0;
      blamed.push(await Promise.all([run('innocent', ['a', 'b', 'c']), run('guilty', ['bad'])]));
    }
    expect(blamed[0]).toEqual([false, false]);
    // From then on every text of the crash runs alone: the innocent ones pass, the bad one is lost alone every time.
    expect(blamed.slice(1).every(([innocent]) => innocent !== true)).toBe(true);
    expect(blamed.slice(1).map(([, guilty]) => guilty)).toEqual([true, true, true]);
    expect(blamed.map(([innocent]) => innocent)).toContain('done');
  });
});

describe('a PDF run that failed for another reason', () => {
  test.each([
    ['a bad answer', engineError('engine_bad_output')],
    ['an engine that fails on this string', engineError('engine_unavailable', 500)],
  ])('%s keeps its own error, so the failure cap applies', async (_name, error) => {
    const engine = engineThatFails(error);
    const own = new Error('the run left 1 string(s) without a translation');
    await expect(withOutages(ITEM, clientWith({}), live(), async () => { await ask(engine); throw own; })).rejects.toBe(own);
    await withOutages(ITEM, clientWith({ code: 'pdf_engine_failed' }), live(), async (client) => {
      await ask(engine);
      expect((await client.status('t', live())).code).toBe('pdf_engine_failed');
    });
  });

  test('an outage met by another item, or by an earlier attempt of this one, is not its outage', async () => {
    const engine = engineThatFails(engineError('engine_unavailable'));
    await withOutages(ITEM, clientWith({}), live(), async () => { await ask(engine); });
    await ask(engine);
    const own = new Error('boom');
    await expect(withOutages(ITEM, clientWith({}), live(), async () => { await ask(engine, 'item-2'); throw own; })).rejects.toBe(own);
  });

  test('an error that names itself, and the end of an aborted attempt, pass unchanged', async () => {
    const engine = engineThatFails(engineError('engine_unavailable'));
    const stale = Object.assign(new Error('stale'), { code: 'stale_attempt' });
    await expect(withOutages(ITEM, clientWith({}), live(), async () => { await ask(engine); throw stale; })).rejects.toBe(stale);
    const aborted = new Error('stopped');
    await expect(withOutages(ITEM, clientWith({}), AbortSignal.abort(), async () => { await ask(engine); throw aborted; })).rejects.toBe(aborted);
  });

  test('the other methods of the engine stay as they are', async () => {
    const engine = noteOutages({ translate: async () => ({ text: 'x' }), checkPair: async () => 'checked' } as any);
    await expect(engine.checkPair({ source: 'en', target: 'uk' }, live())).resolves.toBe('checked');
    await expect(ask(engine)).resolves.toEqual({ text: 'x' });
  });
});

describe('the client of the PDF engine service', () => {
  let server: Server | undefined;
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });
  async function serve(listener: RequestListener): Promise<string> {
    server = createServer(listener);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const run = { token: 't', jobId: 'j', source: 'en', target: 'uk', bytes: new Uint8Array([1]), startupS: 1, perPageS: 1, maxPages: 1 };
  const everyCall = (client: PdfEngineClient, signal = live()): Array<Promise<unknown>> =>
    [client.start(run, signal), client.status('t', signal), client.output('t', signal)];

  const expectAway = async (client: PdfEngineClient): Promise<void> => {
    for (const call of await Promise.allSettled(everyCall(client))) {
      expect(call).toMatchObject({ status: 'rejected', reason: { code: 'pdf_engine_unavailable' } });
      expect((call as PromiseRejectedResult).reason).toBeInstanceOf(EngineOutageError);
    }
  };

  test('a service that refuses the connection is away', async () => {
    const url = await serve((_q, r) => r.end());
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    await expectAway(createPdfEngineClient(url));
  });

  test('a service that takes the request and never answers is away after the call limit', async () => {
    await expectAway(createPdfEngineClient(await serve(() => undefined), { callLimitMs: 100 }));
  });

  test('a service that stops in the middle of its answer is away', async () => {
    const url = await serve((_q, response) => {
      response.writeHead(200, { 'content-length': '100' });
      response.write('part', () => response.destroy());
    });
    await expectAway(createPdfEngineClient(url));
  });

  test('a 503 is away; a restarted service that does not know the run is away too', async () => {
    let status = 503;
    const client = createPdfEngineClient(await serve((_q, response) => { response.writeHead(status); response.end('{}'); }));
    await expectAway(client);
    status = 404;
    await expect(client.status('t', live())).rejects.toBeInstanceOf(RunLostError);
    await expect(client.output('t', live())).rejects.toMatchObject({ code: 'pdf_engine_unavailable' });
  });

  test('a refusal of the request is a fault, and 429 is still "busy"', async () => {
    let status = 400;
    const client = createPdfEngineClient(await serve((_q, response) => { response.writeHead(status); response.end('{}'); }));
    for (const call of await Promise.allSettled(everyCall(client))) {
      expect((call as PromiseRejectedResult).reason).not.toBeInstanceOf(EngineOutageError);
    }
    status = 429;
    await expect(client.start(run, live())).resolves.toBe('busy');
  });

  test('a call the runtime ended is not an outage', async () => {
    const controller = new AbortController();
    const client = createPdfEngineClient(await serve(() => controller.abort(new Error('stopped'))));
    await expect(client.status('t', controller.signal)).rejects.not.toBeInstanceOf(EngineOutageError);
  });
});
