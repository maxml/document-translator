import { Client } from 'pg';
import { createIsolatedPostgres } from './postgres';

// criterion 10.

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
