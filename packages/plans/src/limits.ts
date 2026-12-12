import { Pool } from 'pg';
import type { AccountLimits, PlanLimits, Queryable } from './types';

type NamedLimits = { name: string } & PlanLimits;

function toLimit(value: unknown, column: string): number {
  if (value === null || value === undefined) {
    throw new Error(`Limit column ${column} is missing`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`Limit column ${column} is not a safe integer: ${String(value)}`);
  }
  return n;
}

function readLimits(row: any): PlanLimits {
  return {
    maxPdfBytes: toLimit(row.max_pdf_bytes, 'max_pdf_bytes'),
    maxTextBytes: toLimit(row.max_text_bytes, 'max_text_bytes'),
    maxPdfPages: toLimit(row.max_pdf_pages, 'max_pdf_pages'),
    maxTranslationsAtOnce: toLimit(row.max_translations_at_once, 'max_translations_at_once'),
  };
}

function requireString(value: unknown, what: string): void {
  if (typeof value !== 'string') {
    throw new TypeError(`${what} must be a string`);
  }
}

// Reads the limits of the account's current plan; throws when the account does not exist.
export async function limitsFor(db: Queryable, accountId: string): Promise<AccountLimits> {
  requireString(accountId, 'accountId');
  const { rows } = await db.query(
    `SELECT plans.name AS plan_name, plans.max_pdf_bytes, plans.max_text_bytes,
            plans.max_pdf_pages, plans.max_translations_at_once
       FROM accounts
       JOIN plans ON plans.name = accounts.plan_name
      WHERE accounts.id = $1`,
    [accountId],
  );
  const row = rows[0];
  if (!row) {
    throw new Error(`No account or plan found for account ${accountId}`);
  }
  return { plan: String(row.plan_name), ...readLimits(row) };
}

// Reads the limits stored for one job; never consults the plan.
export async function limitsOfJob(db: Queryable, jobId: string): Promise<PlanLimits> {
  requireString(jobId, 'jobId');
  const { rows } = await db.query(
    `SELECT max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once
       FROM job_limits
      WHERE job_id = $1`,
    [jobId],
  );
  const row = rows[0];
  if (!row) {
    throw new Error(`No stored limits for job ${jobId}`);
  }
  return readLimits(row);
}

// Reads every plan, ordered by name.
export async function allPlans(db: Queryable): Promise<NamedLimits[]> {
  const { rows } = await db.query(
    `SELECT name, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once
       FROM plans
      ORDER BY name`,
  );
  return rows.map((row) => ({ name: String(row.name), ...readLimits(row) }));
}

// Reads the email address of an account.
export async function emailOf(db: Queryable, accountId: string): Promise<string> {
  requireString(accountId, 'accountId');
  const { rows } = await db.query('SELECT email FROM accounts WHERE id = $1', [accountId]);
  const row = rows[0];
  if (!row || typeof row.email !== 'string') {
    throw new Error(`No email found for account ${accountId}`);
  }
  return row.email;
}

// Writes the limits a job was admitted under, inside the caller's transaction.
export async function storeLimits(tx: Queryable, jobId: string, limits: PlanLimits): Promise<void> {
  await tx.query(
    `INSERT INTO job_limits (job_id, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once)
     VALUES ($1, $2, $3, $4, $5)`,
    [jobId, limits.maxPdfBytes, limits.maxTextBytes, limits.maxPdfPages, limits.maxTranslationsAtOnce],
  );
}

export type Plans = {
  limitsFor(accountId: string): Promise<AccountLimits>;
  limitsOfJob(jobId: string): Promise<PlanLimits>;
  allPlans(): Promise<NamedLimits[]>;
  emailOf(accountId: string): Promise<string>;
  close(): Promise<void>;
};

// Builds the pool-backed reader of plan limits; every call reads the database.
export function createPlans(options: { databaseUrl: string }): Plans {
  const pool = new Pool({ connectionString: options.databaseUrl, max: 4 });
  pool.on('error', () => {});
  return {
    limitsFor: (accountId) => limitsFor(pool, accountId),
    limitsOfJob: (jobId) => limitsOfJob(pool, jobId),
    allPlans: () => allPlans(pool),
    emailOf: (accountId) => emailOf(pool, accountId),
    close: () => pool.end(),
  };
}
