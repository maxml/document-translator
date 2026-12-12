// The harness must recognise a refused or reset connection as "the API is not reachable now". The whole-stack restart
// scenario failed with an unhandled "fetch failed" because the check was `instanceof TypeError` and fetch rejects with
// a TypeError from another realm than the jest test context. This starts nothing: it connects to a closed port.
import { createServer } from 'node:net';
import { isNetworkFailure } from './support/stack';

describe('network failure detection of the e2e harness', () => {
  it('recognises the rejection of a real fetch to a port nobody listens on', async () => {
    const server = createServer();
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const { port } = server.address() as { port: number };
    await new Promise<void>((ok) => server.close(() => ok()));
    const error = await fetch(`http://127.0.0.1:${port}/`).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeDefined();
    expect(isNetworkFailure(error)).toBe(true);
  });

  it('does not take any other error for a network failure', () => {
    expect(isNetworkFailure(new Error('fetch failed'))).toBe(false);
    expect(isNetworkFailure(new TypeError('Invalid URL'))).toBe(false);
    expect(isNetworkFailure('fetch failed')).toBe(false);
  });
});
