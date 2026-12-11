import { Client } from 'pg';
import { connect } from 'amqplib';
import { createIsolatedPostgres } from './postgres';
import { createIsolatedRabbit } from './rabbit';

// criteria 10 and 11.

describe('criterion 10: a second createIsolatedPostgres() in the same file', () => {
  it('returns a different database; a table created in the first is invisible in the second', async () => {
    const first = await createIsolatedPostgres();
    const second = await createIsolatedPostgres();
    try {
      expect(second.database).not.toBe(first.database);
      expect(second.connectionString).not.toBe(first.connectionString);

      const a = new Client({ connectionString: first.connectionString });
      const b = new Client({ connectionString: second.connectionString });
      await a.connect();
      await b.connect();
      try {
        await a.query('CREATE TABLE only_in_first (v int)');
        await a.query('INSERT INTO only_in_first VALUES (1)');
        const seen = await b.query<{ n: string }>(
          "SELECT count(*)::text AS n FROM information_schema.tables WHERE table_name = 'only_in_first'",
        );
        expect(seen.rows[0]!.n).toBe('0');
        const own = await a.query<{ current_database: string }>('SELECT current_database()');
        expect(own.rows[0]!.current_database).toBe(first.database);
      } finally {
        await a.end();
        await b.end();
      }
    } finally {
      await first.close();
      await second.close();
    }
  });
});

describe('criterion 11: RabbitMQ helper', () => {
  it('publishes one message and consumes exactly that message from a queue in its own vhost', async () => {
    const rabbit = await createIsolatedRabbit();
    const conn = await connect(rabbit.url);
    try {
      expect(rabbit.vhost).not.toBe('/');
      const ch = await conn.createChannel();
      await ch.assertQueue('work', { durable: false });
      const body = `payload-${Date.now()}`;
      ch.sendToQueue('work', Buffer.from(body));
      const received: string[] = [];
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no message within 10 s')), 10_000);
        void ch.consume(
          'work',
          (msg) => {
            if (msg) received.push(msg.content.toString());
            clearTimeout(timer);
            resolve();
          },
          { noAck: true },
        );
      });
      await new Promise((r) => setTimeout(r, 500));
      expect(received).toEqual([body]);
    } finally {
      await conn.close();
      await rabbit.close();
    }
  });

  it('two calls return two different vhosts', async () => {
    const a = await createIsolatedRabbit();
    const b = await createIsolatedRabbit();
    try {
      expect(a.vhost).not.toBe(b.vhost);
    } finally {
      await a.close();
      await b.close();
    }
  });
});
