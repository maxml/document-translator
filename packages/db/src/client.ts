import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { Prisma, PrismaClient } from '../generated/prisma/client';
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
  override query(...args: any[]): any {
    const out = (super.query as (...a: unknown[]) => unknown).apply(this, args);
    return isThenable(out) ? out.then(voidAsText) : out;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override async connect(...args: any[]): Promise<any> {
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

// Map a driver adapter serialization conflict to the documented P2034 error.
function rethrowConflict(error: unknown): never {
  if (typeof error === 'object' && error !== null) {
    const { message, cause } = error as { message?: unknown; cause?: unknown };
    const info = (typeof cause === 'object' && cause !== null ? cause : {}) as {
      originalCode?: unknown;
      kind?: unknown;
    };
    if (
      info.originalCode === '40001' ||
      info.kind === 'TransactionWriteConflict' ||
      message === 'TransactionWriteConflict'
    ) {
      throw new Prisma.PrismaClientKnownRequestError(
        'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
        {
          code: 'P2034',
          clientVersion: Prisma.prismaVersion.client,
          meta: { driverAdapterError: error },
        },
      );
    }
  }
  // Any other error is rethrown unchanged.
  throw error;
}

export function createDbClient(options: DbClientOptions): DbClient {
  const pool = new VoidSafePool({
    connectionString: options.url,
    max: options.poolSize ?? DB_POOL_SIZE,
    // Startup parameters beat a role-level or database-level setting: every connection runs with the
    // session time zone and the search path this package relies on, whatever ALTER ROLE says.
    options: `-c TimeZone=${DB_SESSION_TIME_ZONE} -c search_path=public`,
  });
  // An idle connection killed by the server must not crash the process;
  // the pool drops it and opens a new one.
  pool.on('error', () => undefined);
  const base = new PrismaClient({ adapter: new PrismaPg(pool) });
  // Proxy: only the $transaction property is wrapped, the rest is bound to base.
  return new Proxy(base, {
    get(target, prop) {
      if (prop === '$disconnect') {
        // The adapter does not close a pool it was handed, so close it here.
        return async () => {
          await target.$disconnect();
          if (!pool.ending) await pool.end();
        };
      }
      if (prop === '$transaction') {
        return (...args: unknown[]) =>
          (target.$transaction as (...a: unknown[]) => Promise<unknown>)
            .apply(target, args)
            .catch(rethrowConflict);
      }
      const value: unknown = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
