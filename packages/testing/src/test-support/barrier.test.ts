import { Barrier } from './barrier';

// The isolation barrier (F3): bounded, in-process, cannot deadlock. Docker-free.

describe('Barrier', () => {
  it('releases both parties once both have arrived', async () => {
    const barrier = new Barrier(2, 5_000);
    const order: string[] = [];
    const a = barrier.arrive().then(() => order.push('a'));
    await new Promise((r) => setTimeout(r, 50));
    expect(order).toEqual([]); // one of two is not enough
    const b = barrier.arrive().then(() => order.push('b'));
    await Promise.all([a, b]);
    expect(order.sort()).toEqual(['a', 'b']);
  });

  it('a lone party rejects at the timeout instead of hanging', async () => {
    const barrier = new Barrier(2, 200);
    const started = Date.now();
    await expect(barrier.arrive()).rejects.toThrow(/1 of 2 arrived within 200 ms/);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('abort releases a waiting party at once with the failing party error', async () => {
    const barrier = new Barrier(2, 30_000);
    const waiting = barrier.arrive();
    const started = Date.now();
    barrier.abort(new Error('side b failed to start'));
    await expect(waiting).rejects.toThrow('side b failed to start');
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('abort before anyone arrived rejects the later arrival, with no unhandled rejection', async () => {
    const barrier = new Barrier(2, 30_000);
    barrier.abort(new Error('early failure'));
    await new Promise((r) => setTimeout(r, 20));
    await expect(barrier.arrive()).rejects.toThrow('early failure');
  });

  it('a party arriving after the timeout also rejects', async () => {
    const barrier = new Barrier(2, 100);
    await new Promise((r) => setTimeout(r, 250));
    await expect(barrier.arrive()).rejects.toThrow(/arrived within 100 ms/);
  });

  it('a barrier of one party releases at once; fewer than one party is refused', async () => {
    await expect(new Barrier(1, 1_000).arrive()).resolves.toBeUndefined();
    expect(() => new Barrier(0)).toThrow(/at least one party/);
  });
});
