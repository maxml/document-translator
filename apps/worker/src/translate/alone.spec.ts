import { AloneGate } from './alone';

const live = (): AbortSignal => new AbortController().signal;
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A gate with calls the test ends by hand; `log` holds the order of starts, `blamed` the verdict of each loss. */
function setup() {
  const gate = new AloneGate();
  const log: string[] = [];
  const blamed: Array<[string, boolean]> = [];
  const ends = new Map<string, { ok(): void; lose(): void; fail(): void }>();
  const call = (key: string, signal = live()): Promise<unknown> =>
    gate.run(key, signal, () => new Promise<string>((resolve, reject) => {
      log.push(key);
      ends.set(key, { ok: () => resolve(key), lose: () => reject(new Error('lost')), fail: () => reject(new Error('other')) });
    }), (error) => (error as Error).message === 'lost', (_error, alone) => blamed.push([key, alone])).catch((e: unknown) => e);
  return { gate, log, blamed, call, end: (key: string) => ends.get(key)! };
}

test('calls run side by side while nothing was lost', async () => {
  const { log, call, end } = setup();
  const all = [call('a'), call('b'), call('c')];
  await tick();
  expect(log).toEqual(['a', 'b', 'c']);
  ['a', 'b', 'c'].forEach((key) => end(key).ok());
  expect(await Promise.all(all)).toEqual(['a', 'b', 'c']);
});

test('a loss in company blames nobody, the last of the lost calls included', async () => {
  const { blamed, call, end } = setup();
  const all = [call('a'), call('b')];
  await tick();
  end('a').lose();
  await tick();
  end('b').lose();
  await Promise.all(all);
  expect(blamed).toEqual([['a', false], ['b', false]]);
});

test('a suspect waits for the running calls, runs alone, and calls that come later wait for it', async () => {
  const { log, blamed, call, end } = setup();
  const first = call('bad');
  await tick();
  end('bad').lose();
  await first;
  expect(blamed).toEqual([['bad', true]]);
  log.length = 0;
  const a = call('a');
  const bad = call('bad');
  const b = call('b');
  await tick();
  expect(log).toEqual(['a']);
  end('a').ok();
  await a;
  await tick();
  expect(log).toEqual(['a', 'bad']);
  end('bad').lose();
  await bad;
  await tick();
  expect(log).toEqual(['a', 'bad', 'b']);
  end('b').ok();
  await b;
  expect(blamed).toEqual([['bad', true], ['bad', true]]);
});

test('a suspect that passes is cleared, and an error that lost no engine makes no suspect', async () => {
  const { log, call, end } = setup();
  let one = call('a');
  await tick();
  end('a').lose();
  await one;
  one = call('a');
  await tick();
  end('a').ok();
  await one;
  one = call('f');
  await tick();
  end('f').fail();
  await one;
  log.length = 0;
  const all = [call('x'), call('a'), call('f')];
  await tick();
  expect(log).toEqual(['x', 'a', 'f']);
  ['x', 'a', 'f'].forEach((key) => end(key).ok());
  await Promise.all(all);
});

test('a waiting suspect whose caller goes away leaves the queue and holds nobody back', async () => {
  const { log, call, end } = setup();
  const lost = call('bad');
  await tick();
  end('bad').lose();
  await lost;
  log.length = 0;
  const a = call('a');
  const controller = new AbortController();
  const bad = call('bad', controller.signal);
  const b = call('b');
  await tick();
  expect(log).toEqual(['a']);
  controller.abort(new Error('gone'));
  expect(await bad).toMatchObject({ message: 'gone' });
  await tick();
  expect(log).toEqual(['a', 'b']);
  end('a').ok();
  end('b').ok();
  await Promise.all([a, b]);
});
