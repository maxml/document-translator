// The only place that reads Prisma 7 error codes and database SQLSTATE codes.
// Callers use the functions below instead of comparing codes.

// Prisma library codes.
const PRISMA_UNIQUE = 'P2002';
// For tests of other packages that must build the error a model call raises (mocks); never to compare a code.
export const UNIQUE_VIOLATION_LIBRARY_CODE = PRISMA_UNIQUE;
// SQLSTATE of a unique violation, as the driver adapter reports it in the cause of the error.
export const UNIQUE_VIOLATION_SQLSTATE = '23505';
const PRISMA_RAW_QUERY_FAILED = 'P2010';
const PRISMA_WRITE_CONFLICT = 'P2034';
const PRISMA_TRANSACTION_API = 'P2028';

// Database (SQLSTATE) codes.
const SQLSTATE_UNIQUE_VIOLATION = '23505';
const SQLSTATE_CHECK_VIOLATION = '23514';
const SQLSTATE_SERIALIZATION_FAILURE = '40001';

// Message patterns.
const UNIQUE_NAME = /unique constraint "([^"]+)"/;
const CHECK_NAME = /check constraint "([^"]+)"/;
const WAIT_MESSAGE =
  /unable to start a transaction in the given time|timed out fetching a (new )?connection|waited? (for|to acquire) a connection/i;
const EXPIRED_MESSAGE = /expired transaction|timeout for this transaction|transaction already closed/i;

export type TransientDatabaseError = 'fenced_write_timeout' | 'connection_wait_timeout';

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

// Run a reader; an unexpected failure (e.g. a throwing getter) becomes the fallback.
function safe<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

// Prisma library code of the error.
function libCodeOf(error: unknown): string | undefined {
  return isObject(error) ? str(error.code) : undefined;
}

// The driver adapter cause: error.meta.driverAdapterError.cause.
function causeOf(error: unknown): Record<string, unknown> | undefined {
  if (!isObject(error) || !isObject(error.meta)) return undefined;
  const adapter = error.meta.driverAdapterError;
  if (!isObject(adapter)) return undefined;
  return isObject(adapter.cause) ? adapter.cause : undefined;
}

// The database's own code of a cause.
function dbCodeOf(cause: Record<string, unknown>): string | undefined {
  return str(cause.originalCode) ?? str(cause.code);
}

// First capture group of a pattern applied to the cause's message text.
function nameIn(cause: Record<string, unknown>, pattern: RegExp): string | undefined {
  const text = str(cause.originalMessage) ?? str(cause.message) ?? '';
  return pattern.exec(text)?.[1];
}

function readUnique(error: unknown): string | undefined {
  const lib = libCodeOf(error);
  if (lib !== PRISMA_UNIQUE && lib !== PRISMA_RAW_QUERY_FAILED) return undefined;
  const cause = causeOf(error);
  if (cause === undefined || dbCodeOf(cause) !== SQLSTATE_UNIQUE_VIOLATION) return undefined;
  const index = isObject(cause.constraint) ? str(cause.constraint.index) : undefined;
  return index ?? nameIn(cause, UNIQUE_NAME);
}

function readCheck(error: unknown): string | undefined {
  const cause = causeOf(error);
  if (cause === undefined || dbCodeOf(cause) !== SQLSTATE_CHECK_VIOLATION) return undefined;
  return nameIn(cause, CHECK_NAME);
}

function readWriteConflict(error: unknown): boolean {
  const lib = libCodeOf(error);
  if (lib === PRISMA_WRITE_CONFLICT) return true;
  if (lib === PRISMA_RAW_QUERY_FAILED) {
    const cause = causeOf(error);
    if (cause !== undefined && dbCodeOf(cause) === SQLSTATE_SERIALIZATION_FAILURE) return true;
  }
  // Raw driver error (node-postgres), directly or one level down.
  if (!isObject(error)) return false;
  if (error.code === SQLSTATE_SERIALIZATION_FAILURE) return true;
  return isObject(error.cause) && dbCodeOf(error.cause) === SQLSTATE_SERIALIZATION_FAILURE;
}

function readTransient(error: unknown): TransientDatabaseError | undefined {
  if (libCodeOf(error) !== PRISMA_TRANSACTION_API) return undefined;
  const message = isObject(error) ? (str(error.message) ?? '') : '';
  // The wait pattern is checked first.
  if (WAIT_MESSAGE.test(message)) return 'connection_wait_timeout';
  if (EXPIRED_MESSAGE.test(message)) return 'fenced_write_timeout';
  return undefined;
}

// Name of the violated unique constraint (index name), or undefined.
export function uniqueViolation(error: unknown): string | undefined {
  return safe(() => readUnique(error), undefined);
}

// Name of the violated CHECK constraint, or undefined.
export function checkViolation(error: unknown): string | undefined {
  return safe(() => readCheck(error), undefined);
}

// True for a serialization failure (SQLSTATE 40001) in any form.
export function writeConflict(error: unknown): boolean {
  return safe(() => readWriteConflict(error), false);
}

// Transaction timeout or connection wait timeout, or undefined.
export function transientDatabaseError(error: unknown): TransientDatabaseError | undefined {
  return safe(() => readTransient(error), undefined);
}
