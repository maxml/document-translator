import * as crypto from 'node:crypto';
import type * as pg from 'pg';

export const JOB_STATES = ['received', 'checking', 'queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;
export type JobState = (typeof JOB_STATES)[number];
export const TERMINAL_STATES: readonly JobState[] = ['succeeded', 'failed', 'cancelled'];

export interface JobOverrides {
  [column: string]: unknown;
}

// Inserts one row built from `values`; keys whose value is undefined are left out of the statement.
async function insertRow(c: pg.Client, table: string, values: JobOverrides): Promise<string> {
  const entries = Object.entries(values).filter(([, value]) => value !== undefined);
  const columns = entries.map(([column]) => `"${column}"`).join(', ');
  const params = entries.map((_, i) => `$${i + 1}`).join(', ');
  const sql = `INSERT INTO ${table} (${columns}) VALUES (${params}) RETURNING id`;
  const { rows } = await c.query<{ id: string }>(sql, entries.map(([, value]) => value));
  return String(rows[0].id);
}

// jobs.account_id references accounts: a job needs its account row first (DT-043 conductor decision).
export async function ensureAccount(c: pg.Client, id: string): Promise<string> {
  await c.query(
    "INSERT INTO accounts (id, email, password_hash) VALUES ($1, $2, 'x') ON CONFLICT DO NOTHING",
    [id, `${id}@example.test`],
  );
  return id;
}

export async function accountOf(c: pg.Client, jobId: string): Promise<string> {
  const result = await c.query<{ account_id: string }>('SELECT account_id FROM jobs WHERE id = $1', [jobId]);
  return result.rows[0].account_id;
}

export async function insertJob(c: pg.Client, overrides: JobOverrides = {}): Promise<string> {
  // Without an explicit account id the job gets a fresh account; an explicit id is used as given.
  const accountId = 'account_id' in overrides ? overrides.account_id : await ensureAccount(c, crypto.randomUUID());
  return insertRow(c, 'jobs', {
    account_id: accountId,
    idempotency_key: crypto.randomBytes(8).toString('hex'),
    state: 'received',
    upload_content_hash: crypto.randomBytes(16).toString('hex'),
    source_language: 'en',
    source_language_origin: 'user',
    target_language: 'uk',
    deadline_at: new Date(Date.now() + 60 * 60 * 1000),
    ...overrides,
  });
}

export async function insertJobAt(c: pg.Client, state: JobState, overrides: JobOverrides = {}): Promise<string> {
  const merged: JobOverrides = { ...overrides, state };
  if (state === 'failed' && !('error_code' in overrides)) {
    merged.error_code = 'seeded_failure';
  }
  return insertJob(c, merged);
}

export async function jobRow(c: pg.Client, id: string): Promise<Record<string, any>> {
  const { rows } = await c.query('SELECT * FROM jobs WHERE id = $1', [id]);
  if (rows.length === 0) {
    throw new Error(`job ${id} not found`);
  }
  return rows[0];
}

export async function eventRows(c: pg.Client, jobId: string): Promise<Array<Record<string, any>>> {
  const { rows } = await c.query('SELECT * FROM job_events WHERE job_id = $1 ORDER BY seq', [jobId]);
  return rows;
}

export async function insertDocument(c: pg.Client, jobId: string): Promise<string> {
  const { rows } = await c.query<{ id: string }>('INSERT INTO documents (job_id) VALUES ($1) RETURNING id', [jobId]);
  return String(rows[0].id);
}

export async function insertUnit(
  c: pg.Client,
  documentId: string,
  position: number,
  overrides: JobOverrides = {},
): Promise<string> {
  return insertRow(c, 'units', {
    document_id: documentId,
    position,
    state: 'pending',
    failure_count: 0,
    delivery_count: 0,
    dead_reason: null,
    text_source: null,
    ...overrides,
  });
}

export async function tableNames(c: pg.Client): Promise<string[]> {
  const { rows } = await c.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations'`,
  );
  return rows.map((r) => r.relname).sort();
}
