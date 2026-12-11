import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { createIsolatedPostgres } from '@document-translator/testing/postgres';
import { DuplicateUserError, disconnectDatabase, getDatabase } from './index';

// criterion 13: the one transferred integration test. Exercises getDatabase() /
// disconnectDatabase() from ./index against a real Postgres from @document-translator/testing
// (no service in the workflow, no manual compose). Runs under `nx run api:test:integration`.

type Isolated = Awaited<ReturnType<typeof createIsolatedPostgres>>;

describe('getDatabase() against a real Postgres', () => {
  let pg: Isolated;
  const savedUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    pg = await createIsolatedPostgres();
    // Apply the real baseline migration so the Prisma models have their tables.
    const sql = readFileSync(
      join(__dirname, '../../prisma/migrations/20260101000000_init/migration.sql'),
      'utf8',
    );
    const admin = new PrismaClient({
      adapter: new PrismaPg({ connectionString: pg.connectionString }),
    });
    try {
      for (const statement of sql
        .split(/;\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        await admin.$executeRawUnsafe(statement);
      }
    } finally {
      await admin.$disconnect();
    }
    process.env.DATABASE_URL = pg.connectionString;
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (savedUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedUrl;
    await pg?.close();
  });

  it('connects and pings the real server', async () => {
    const db = getDatabase();
    await db.connect();
    expect(await db.ping()).toBe('ok');
  });

  it('persists a user and lists it back from the same database', async () => {
    const db = getDatabase();
    const created = await db.createUser({ email: 'real@example.com', name: 'Real' });
    expect(created.email).toBe('real@example.com');
    const listed = await db.listUsers();
    expect(listed.map((u) => u.email)).toEqual(['real@example.com']);
  });

  it('enforces the unique email constraint of the real schema', async () => {
    const db = getDatabase();
    await expect(
      db.createUser({ email: 'real@example.com', name: 'Again' }),
    ).rejects.toBeInstanceOf(DuplicateUserError);
  });

  it('disconnectDatabase() drops the singleton: the next getDatabase() is a new instance', async () => {
    const first = getDatabase();
    await disconnectDatabase();
    const second = getDatabase();
    expect(second).not.toBe(first);
    await second.connect();
    expect(await second.ping()).toBe('ok');
    // Data written before the disconnect is still there (a real server, not an in-memory fake).
    expect((await second.listUsers()).map((u) => u.email)).toEqual(['real@example.com']);
  });
});
