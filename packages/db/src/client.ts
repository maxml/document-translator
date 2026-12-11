import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../generated/prisma/client';
import { DB_POOL_SIZE, DB_SESSION_TIME_ZONE } from './config';

export type DbClient = PrismaClient;

export interface DbClientOptions {
  url: string;
  poolSize?: number;
}

// WHY: the Prisma driver adapter cannot read a column of the PostgreSQL type
// `void` (type id 2278, the result of `SELECT pg_sleep(1)`) and fails the whole
// raw query with an unsupported-data-type error. The pool relabels such a
// column as `text` (type id 25) in the result; its value is the empty string.
function voidAsText(result: pg.QueryResult): pg.QueryResult {
  if (result.fields) {
    for (const field of result.fields) {
      if (field.dataTypeID === 2278) field.dataTypeID = 25;
    }
  }
  return result;
}

// True for promises (the callback form of pg returns undefined instead).
function isThenable(value: unknown): value is PromiseLike<pg.QueryResult> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

// Clients whose query method is already wrapped.
const patchedClients = new WeakSet<pg.PoolClient>();

// Pool that relabels `void` result columns as `text` (see voidAsText).
class VoidSafePool extends pg.Pool {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(...args: any[]): any {
    const out = (super.query as (...a: unknown[]) => unknown).apply(this, args);
    return isThenable(out) ? out.then(voidAsText) : out;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async connect(...args: any[]): Promise<any> {
    // Callback form: nothing to wrap, return unchanged.
    if (args.length > 0) {
      return (super.connect as (...a: unknown[]) => unknown).apply(this, args);
    }
    const client = await super.connect();
    if (!patchedClients.has(client)) {
      patchedClients.add(client);
      const original = client.query.bind(client) as (...a: unknown[]) => unknown;
      client.query = ((...a: unknown[]) => {
        const out = original(...a);
        return isThenable(out) ? out.then(voidAsText) : out;
      }) as never;
    }
    return client;
  }
}

export function createDbClient(options: DbClientOptions): DbClient {
  const pool = new VoidSafePool({
    connectionString: options.url,
    max: options.poolSize ?? DB_POOL_SIZE,
    // Startup parameter: every connection runs with the session time zone.
    options: `-c TimeZone=${DB_SESSION_TIME_ZONE}`,
  });
  // An idle connection killed by the server must not crash the process;
  // the pool drops it and opens a new one.
  pool.on('error', () => undefined);
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}
