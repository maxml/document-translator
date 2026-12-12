import { getJobStatus, type DbClient } from '@document-translator/db';
import { createIntake, type Intake, type IntakeDeps } from '@document-translator/intake';
import { ProblemError } from '../problem';
import type { IntakeAccount, IntakeRefusal, IntakePort, IntakeStatus, OutputDescriptor } from './intake.port';

/**
 * The read side the intake package of DT-045 adds next to `intakeFile`. Until the integrator connects it the
 * output route answers intake_unavailable; nothing else of the port depends on it.
 */
export interface IntakeOutputReader {
  getOutput(account: IntakeAccount, jobId: string, as?: string): Promise<OutputDescriptor | IntakeRefusal>;
}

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

/**
 * The real intake behind the API's port. `submit` is the one function both doors call (`intakeFile` of the intake
 * package); its refusals are thrown as they are and the problem filter renders each by its own code.
 */
export function createRealIntakePort(
  intake: Intake & Partial<IntakeOutputReader>,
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
    async getOutput(account, jobId, as) {
      if (intake.getOutput === undefined) {
        throw new ProblemError('intake_unavailable', 'The intake package does not provide the output yet.');
      }
      return intake.getOutput(account, jobId, as);
    },
  };
}

/** Builds the port from the dependencies of the intake package. */
export function createIntakePort(deps: IntakeDeps): IntakePort {
  return createRealIntakePort(createIntake(deps), deps.db);
}
