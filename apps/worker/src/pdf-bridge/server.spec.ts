import type { AddressInfo } from 'node:net';
import type { HeldAttempt } from '@document-translator/queue';
import type { TranslateDeps } from '@document-translator/translate';
import { newRun, runRegistry } from '../pdf/registry';
import { bridgeTranslate } from './bridge';
import { createBridgeServer } from './server';

jest.mock('./bridge', () => ({ bridgeTranslate: jest.fn() }));
const bridge = bridgeTranslate as jest.MockedFunction<typeof bridgeTranslate>;

/**
 * Two maps of a run with different meanings. `sent` is every text that left the bridge: the verdict vouches with it for
 * the words of the output. `answers` belongs to the bridge: a string found there is answered from it and never asked
 * again, so it holds only answers that are not the engine's accepted one. Merged into one, either the verdict misses
 * accepted names (a false alarm) or a repeat of a string skips the memo and the repair step.
 */
test('an accepted answer that leaves the bridge is recorded as sent and is not put among the answers a repeat gets', async () => {
  const entry = newRun({ held: {} as HeldAttempt, jobId: 'job', source: 'en', target: 'de' });
  expect(entry.sent).not.toBe(entry.answers);
  runRegistry.add('token', entry);
  const server = createBridgeServer(() => ({}) as TranslateDeps, 5000);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const ask = (text: string) =>
    fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/translate`, { method: 'POST', body: text, headers: { 'x-run-token': 'token' } });
  try {
    bridge.mockResolvedValueOnce({ status: 200, text: 'Laden Sie den Akku' });
    expect(await (await ask('Charge the battery')).text()).toBe('Laden Sie den Akku');
    bridge.mockResolvedValueOnce({ status: 502, reason: 'engine_unavailable' });
    expect((await ask('Wear a helmet')).status).toBe(502);
    expect([...entry.sent]).toEqual([['Charge the battery', 'Laden Sie den Akku']]);
    expect([...entry.answers]).toEqual([]);
  } finally {
    runRegistry.remove('token');
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
