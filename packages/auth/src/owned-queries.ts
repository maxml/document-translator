import { Pool } from 'pg';
import { AuthError } from './auth-error';

export type JobRecord = Record<string, unknown>;
export type DocumentRecord = Record<string, unknown>;
export type JobEventRecord = Record<string, unknown>;

export interface OwnedQueries {
  getJob(accountId: string, jobId: string): Promise<JobRecord | null>;
  listJobs(accountId: string): Promise<JobRecord[]>;
  listDocuments(accountId: string, jobId: string): Promise<DocumentRecord[]>;
  listJobEvents(accountId: string, jobId: string): Promise<JobEventRecord[]>;
  close(): Promise<void>;
}

const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_FORM.test(value);
}

function requireAccountId(value: unknown): string {
  if (!isUuid(value)) {
    throw new AuthError('invalid_input');
  }
  return value;
}

export function createOwnedQueries(options: { databaseUrl: string }): OwnedQueries {
  const pool = new Pool({ connectionString: options.databaseUrl, max: 5 });
  pool.on('error', () => undefined);

  return {
    async getJob(accountId, jobId) {
      const owner = requireAccountId(accountId);
      if (!isUuid(jobId)) return null;
      const result = await pool.query<JobRecord>('SELECT * FROM jobs WHERE id = $1 AND account_id = $2', [jobId, owner]);
      return result.rows[0] ?? null;
    },
    async listJobs(accountId) {
      const result = await pool.query<JobRecord>(
        'SELECT * FROM jobs WHERE account_id = $1 ORDER BY created_at DESC, id',
        [requireAccountId(accountId)],
      );
      return result.rows;
    },
    async listDocuments(accountId, jobId) {
      const owner = requireAccountId(accountId);
      if (!isUuid(jobId)) return [];
      const result = await pool.query<DocumentRecord>(
        'SELECT d.* FROM documents d JOIN jobs j ON j.id = d.job_id WHERE j.account_id = $1 AND d.job_id = $2',
        [owner, jobId],
      );
      return result.rows;
    },
    async listJobEvents(accountId, jobId) {
      const owner = requireAccountId(accountId);
      if (!isUuid(jobId)) return [];
      const result = await pool.query<JobEventRecord>(
        'SELECT e.* FROM job_events e JOIN jobs j ON j.id = e.job_id WHERE j.account_id = $1 AND e.job_id = $2 ORDER BY e.seq',
        [owner, jobId],
      );
      return result.rows;
    },
    async close() {
      await pool.end();
    },
  };
}
