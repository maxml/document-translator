import { Client } from 'pg';
import { connect } from 'amqplib';
import { createIsolatedPostgres } from '../postgres';
import { createIsolatedRabbit } from '../rabbit';
import { Barrier } from './barrier';

// Isolation scenarios (criterion 9). Both clients, a and b, run inside ONE test of ONE file,
// concurrently (Promise.all), each against its own isolated resource. Each writes its own
// marker, meets the other at an in-process Barrier (so both markers exist at the same time),
// then asserts it sees only its own data. Under a shared resource both markers would be
// visible and the assertion fails. Nothing here depends on how Jest schedules files or on
// worker ids, so the result is the same whatever else is in the run.

type Side = 'a' | 'b';
const SIDES: Side[] = ['a', 'b'];

/** Run side a and side b concurrently; a failure of one releases the other at the barrier. */
async function concurrently<T>(barrier: Barrier, side: (me: Side) => Promise<T>): Promise<T[]> {
  const results = await Promise.allSettled(
    SIDES.map((me) =>
      side(me).catch((err: unknown) => {
        barrier.abort(err instanceof Error ? err : new Error(String(err)));
        throw err;
      }),
    ),
  );
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
  return results.map((r) => (r as PromiseFulfilledResult<T>).value);
}

export function postgresIsolationScenario(): void {
  it('two concurrent clients, one database each: each sees only its own row in table t', async () => {
    const barrier = new Barrier(2);
    const own: Record<Side, string[]> = { a: [], b: [] };
    await concurrently(barrier, async (me) => {
      const pgdb = await createIsolatedPostgres();
      const client = new Client({ connectionString: pgdb.connectionString });
      await client.connect();
      try {
        await client.query('CREATE TABLE IF NOT EXISTS t (marker text)');
        await client.query('INSERT INTO t (marker) VALUES ($1)', [`marker-${me}`]);
        await barrier.arrive();
        const rows = await client.query<{ marker: string }>('SELECT marker FROM t');
        own[me] = rows.rows.map((r) => r.marker);
      } finally {
        await client.end();
        await pgdb.close();
      }
    });
    expect(own.a).toEqual(['marker-a']);
    expect(own.b).toEqual(['marker-b']);
  });
}

export function rabbitIsolationScenario(): void {
  it('two concurrent clients, one vhost each: a message published by the other is not consumable here', async () => {
    const barrier = new Barrier(2);
    const got: Record<Side, { first: string | null; left: number }> = {
      a: { first: 'unset', left: -1 },
      b: { first: 'unset', left: -1 },
    };
    await concurrently(barrier, async (me) => {
      const handle = await createIsolatedRabbit();
      const conn = await connect(handle.url);
      try {
        const ch = await conn.createChannel();
        await ch.assertQueue('q', { durable: false });
        ch.sendToQueue('q', Buffer.from(`msg-${me}`));
        await barrier.arrive();
        const first = await waitForMessage(ch, 'q');
        // Exactly one message in this vhost's queue: the other side's message is not here.
        const queue = await ch.checkQueue('q');
        got[me] = { first, left: queue.messageCount };
      } finally {
        await conn.close();
        await handle.close();
      }
    });
    expect(got.a).toEqual({ first: 'msg-a', left: 0 });
    expect(got.b).toEqual({ first: 'msg-b', left: 0 });
  });
}

async function waitForMessage(
  ch: Awaited<ReturnType<Awaited<ReturnType<typeof connect>>['createChannel']>>,
  queue: string,
  timeoutMs = 10_000,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const msg = await ch.get(queue, { noAck: true });
    if (msg) return msg.content.toString();
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}
