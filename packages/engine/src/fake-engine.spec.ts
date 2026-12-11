import { loadDeadlines } from '../../config/src/deadlines/index';
import { engineErrors } from '../../shared-types/src/errors/engine';
import { createEngineAdapter, createFakeEngine, EngineError } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from './testing/stub-engine';

type Fake = ReturnType<typeof createFakeEngine>;
type TranslateInput = Parameters<Fake['translate']>[0];
type Code = Parameters<Fake['failNext']>[0];

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = {
  imageDigest: DEFAULT_DIGEST,
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};
const signal = new AbortController().signal;
const methods = ['translate', 'detect', 'languages', 'checkPair', 'health'];
const input = (text: string): TranslateInput => ({
  text,
  format: 'text',
  source: 'en',
  target: 'uk',
  requestId: 'req-1',
});

// Collects the function properties (own and inherited) with their arity.
const functionLengths = (obj: object): Map<string, number> => {
  const found = new Map<string, number>();
  let proto: object | null = obj;
  while (proto && proto !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      const value = (obj as Record<string, unknown>)[name];
      if (name !== 'constructor' && typeof value === 'function') found.set(name, value.length);
    }
    proto = Object.getPrototypeOf(proto) as object | null;
  }
  return found;
};

const rejectionCode = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(EngineError);
    return (error as EngineError).code;
  }
  return undefined;
};

describe('the fake engine implements the interface of the adapter, records every call and can be scripted to fail', () => {
  it('has the same function names and arities as the real adapter', async () => {
    const stub = await startStubEngine();
    try {
      const real = createEngineAdapter({ baseUrl: stub.url, ...args });
      const fake = createFakeEngine();
      const realFns = functionLengths(real);
      const fakeFns = functionLengths(fake);
      const names = [...realFns.keys()].sort();
      expect(names).toEqual(expect.arrayContaining(methods));
      for (const name of names) {
        expect(fakeFns.has(name)).toBe(true);
        expect(fakeFns.get(name)).toBe(realFns.get(name));
      }
    } finally {
      await stub.close();
    }
  });

  it('records every call in order, with the arguments received', async () => {
    const fake = createFakeEngine();
    const first = input('first');
    const second = input('second');
    const result = await fake.translate(first, signal);
    await fake.detect('some text sample', signal);
    await fake.translate(second, signal);
    expect(typeof result.text).toBe('string');
    expect(result.billedChars).toBe('first'.length);
    expect(fake.calls).toHaveLength(3);
    expect(fake.calls.map((call) => call.method)).toEqual(['translate', 'detect', 'translate']);
    expect(fake.calls[0]?.args[0]).toEqual(first);
    expect(fake.calls[1]?.args[0]).toEqual('some text sample');
    expect(fake.calls[2]?.args[0]).toEqual(second);
  });

  it('fails the next call with the scripted code, then succeeds again', async () => {
    const fake = createFakeEngine();
    fake.failNext('engine_unavailable');
    expect(await rejectionCode(fake.translate(input('a'), signal))).toBe('engine_unavailable');
    expect(fake.calls).toHaveLength(1);
    await expect(fake.translate(input('b'), signal)).resolves.toBeDefined();
    expect(fake.calls).toHaveLength(2);
  });

  it('fails the given number of calls and then recovers', async () => {
    const fake = createFakeEngine();
    fake.failNext('engine_timeout', 2);
    expect(await rejectionCode(fake.translate(input('a'), signal))).toBe('engine_timeout');
    expect(await rejectionCode(fake.translate(input('b'), signal))).toBe('engine_timeout');
    await expect(fake.translate(input('c'), signal)).resolves.toBeDefined();
    expect(fake.calls).toHaveLength(3);
  });

  it.each(Object.keys(engineErrors))('rejects languages with exactly the code %s', async (code) => {
    const fake = createFakeEngine();
    fake.failNext(code as Code);
    expect(await rejectionCode(fake.languages(signal))).toBe(code);
  });

  it('rejects with aborted when the signal is already aborted, and records the call', async () => {
    const fake = createFakeEngine();
    const controller = new AbortController();
    controller.abort();
    expect(await rejectionCode(fake.translate(input('a'), controller.signal))).toBe('aborted');
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]?.method).toBe('translate');
  });

  it('keeps calls and scripted failures independent between fakes', async () => {
    const one = createFakeEngine();
    const two = createFakeEngine();
    one.failNext('engine_unavailable');
    await expect(two.translate(input('a'), signal)).resolves.toBeDefined();
    expect(two.calls).toHaveLength(1);
    expect(one.calls).toHaveLength(0);
    expect(await rejectionCode(one.translate(input('b'), signal))).toBe('engine_unavailable');
    expect(two.calls).toHaveLength(1);
  });

  it('resolves in-process without any network call', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error('network call attempted');
    }) as typeof fetch;
    try {
      const fake = createFakeEngine();
      await expect(fake.translate(input('offline'), signal)).resolves.toBeDefined();
      await expect(fake.health(signal)).resolves.toBeDefined();
    } finally {
      globalThis.fetch = original;
    }
  });
});
