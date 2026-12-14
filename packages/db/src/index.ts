// Public surface of the package: re-exports only.
export { createDbClient } from './client';
export type { DbClient, DbClientOptions } from './client';
export { DB_POOL_SIZE } from './config';
export { JOB_STATES, JOB_TRANSITIONS, TERMINAL_JOB_STATES } from './transitions';
export type { JobState } from './transitions';
export { narrowJobDeadline } from './deadline';
export { getJobStatus } from './status';
export type { FlaggedNotSent, JobStatus, KeptStrings, UnitStatusGroup } from './status';
export {
  uniqueViolation,
  checkViolation,
  writeConflict,
  transientDatabaseError,
  UNIQUE_VIOLATION_LIBRARY_CODE,
  UNIQUE_VIOLATION_SQLSTATE,
} from './errors';
export type { Prisma } from '../generated/prisma/client';
