import { writeFileSync } from 'node:fs';
import { Client } from 'pg';
import { STATE_FILE_ENV } from '../config';
import { createIsolatedPostgres } from '../postgres';

// Child-run fixture for cleanup.integration.test.ts (criterion 12). NOT matched by the
// integration config's testMatch; the parent test passes it explicitly with --testMatch.
//   HOLD_MODE=hold: start a Postgres database, report, then sleep until killed.
//   HOLD_MODE=ping: start a Postgres database, run SELECT 1, report, finish normally.
// HOLD_REPORT_FILE receives { statePath } (the globalSetup state path the worker got).

describe('child run', () => {
  it('runs', async () => {
    const mode = process.env.HOLD_MODE;
    const report = process.env.HOLD_REPORT_FILE;
    if (!report) throw new Error('HOLD_REPORT_FILE is required');
    const pg = await createIsolatedPostgres();
    const client = new Client({ connectionString: pg.connectionString });
    await client.connect();
    const one = await client.query<{ one: number }>('SELECT 1 AS one');
    expect(one.rows[0]!.one).toBe(1);
    await client.end();
    if (mode === 'hold') {
      writeFileSync(report, JSON.stringify({ statePath: process.env[STATE_FILE_ENV] ?? null }));
      await new Promise((r) => setTimeout(r, 600_000));
      return;
    }
    writeFileSync(report, JSON.stringify({ statePath: process.env[STATE_FILE_ENV] ?? null }));
    await pg.close();
  }, 900_000);
});
