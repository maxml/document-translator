import { getJobStatus, type DbClient } from '@document-translator/db';
import { createIntake, type Intake, type IntakeDeps } from '@document-translator/intake';
import { ProblemError } from '../problem';
import type { FileStore } from '@document-translator/storage';
import type { IntakePort, IntakeStatus, RecentJob } from './intake.port';

/** The renditions a job's output can have (its own file extension) and their content types. */
const RENDITIONS: Readonly<Record<string, string>> = { md: 'text/markdown; charset=utf-8', pdf: 'application/pdf' };

/** The status of the jobs table rows, plus the source language and who named it (user or detection). */
export async function readStatus(db: DbClient, accountId: string, jobId: string): Promise<IntakeStatus | null> {
  const status = await getJobStatus(db, accountId, jobId);
  if (status === null) return null;
  const rows = (await db.$queryRaw`
    SELECT source_language, source_language_origin FROM jobs
     WHERE id = ${jobId}::uuid AND account_id = ${accountId}::uuid`) as Array<{
    source_language: string | null;
    source_language_origin: string | null;
  }>;
  const origin = rows[0]?.source_language_origin;
  return {
    ...status,
    sourceLanguage: rows[0]?.source_language ?? null,
    sourceLanguageOrigin: origin === 'user' || origin === 'detected' ? origin : null,
  };
}

/** The newest jobs of one account: the account is part of the condition, so no other account's job can be listed. */
export async function listRecentJobs(db: DbClient, accountId: string, limit: number): Promise<RecentJob[]> {
  const bounded = Math.max(1, Math.min(50, Math.floor(limit)));
  const rows = (await db.$queryRaw`
    SELECT id, state, target_language, source_language, error_code, low_confidence_count, created_at FROM jobs
     WHERE account_id = ${accountId}::uuid ORDER BY created_at DESC, id LIMIT ${bounded}`) as Array<{
    id: string;
    state: string;
    target_language: string;
    source_language: string | null;
    error_code: string | null;
    low_confidence_count: number | null;
    created_at: Date;
  }>;
  return rows.map((row) => ({
    jobId: row.id,
    state: row.state,
    targetLanguage: row.target_language,
    sourceLanguage: row.source_language,
    errorCode: row.error_code,
    lowConfidenceCount: Number(row.low_confidence_count ?? 0),
    createdAt: row.created_at,
  }));
}

/**
 * The real intake behind the API's port. `submit` is the one function both doors call (`intakeFile` of the intake
 * package); its refusals are thrown as they are and the problem filter renders each by its own code.
 */
export function createRealIntakePort(
  intake: Intake,
  db: DbClient,
): IntakePort {
  return {
    async submit(account, request) {
      const job = await intake.intakeFile(account, {
        stream: request.stream,
        declaredName: request.declaredName,
        declaredType: request.declaredType,
        targetLanguage: request.targetLanguage,
        sourceLanguage: request.sourceLanguage,
        idempotencyKey: request.idempotencyKey,
      });
      return { jobId: job.jobId, created: job.created };
    },
    getStatus: (account, jobId) => readStatus(db, account.accountId, jobId),
    listRecent: (account, limit) => listRecentJobs(db, account.accountId, limit),
    async getOutput(account, jobId, as) {
      if (as !== undefined && !(as in RENDITIONS)) {
        return { refusal: { code: 'unsupported_rendition', detail: `No rendition is named "${as}".` } };
      }
      // The intake throws its own refusals (`job_not_found`, `output_not_ready`); the problem filter renders them.
      // It streams the object the document names in `output_key` from the result store.
      const output = await intake.getOutput(account, jobId);
      // The one rendition of a job is its own translated file: `md` for a Markdown job, `pdf` for a PDF job.
      const extension = output.name.split('.').pop() ?? '';
      if (as !== undefined && as !== extension) {
        output.stream.destroy();
        return { refusal: { code: 'unsupported_rendition', detail: `No rendition is named "${as}".` } };
      }
      return { stream: output.stream, filename: output.name, contentType: RENDITIONS[extension] ?? 'application/octet-stream' };
    },
  };
}

/** Builds the port from the dependencies of the intake package. */
export function createIntakePort(deps: IntakeDeps & { resultStore: FileStore }): IntakePort {
  return createRealIntakePort(createIntake(deps), deps.db);
}
