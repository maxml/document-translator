// Public surface of the intake package: the one function both doors call to turn an uploaded file into a job.
//   const intake = createIntake({ db, queue, store, plans, deadlines, languages });
//   const { jobId, uploadId, created } = await intake.intakeFile(account, { stream, declaredName, targetLanguage, idempotencyKey });
// Order: the account is not blocked; the file is read within the server ceiling and is not empty; a key already used is
// answered at once (same request: its ids, else idempotency_conflict) with no other dependency; otherwise the file has a
// known type, fits the plan's size limit and is read into a Document; the languages are on the engine's list; the bytes are stored; then one
// READ COMMITTED transaction admits the job (plan limit on translations at once) and writes the upload, the job with its
// limits and deadline, the document and the first queue item. Any refusal leaves no file, no job and no queue item.
import type { Readable } from 'node:stream';
import type { FileStore } from '@document-translator/storage';
import { IntakeError } from './errors';
import { assertNotBlocked, replayOf, submitTranslation } from './submit';
import type { SubmitDeps, SubmittedJob, TranslationRequest } from './submit';
import { contentSha256, readUpload, releaseBytes } from './release/gate';
import { readOutput, readStatus } from './read';
import type { JobOutput, JobStatus } from './read';

export type { JobOutput, JobStatus } from './read';

export { IntakeError } from './errors';
export type { IntakeErrorCode } from './errors';
export { ReleasedFile } from './release/gate';
export type { SubmitDeps, SubmittedJob, TranslationRequest, LanguageEntry } from './submit';

/** The authenticated account; every function takes it first, so a call without an identity cannot be written. */
export interface Account {
  readonly accountId: string;
}

export interface IntakeFileInput extends TranslationRequest {
  stream: Readable;
  declaredName: string;
  declaredType?: string | undefined;
  idempotencyKey: string;
}

export interface IntakeDeps extends SubmitDeps {
  /** The size no plan may pass; default 25 MiB. */
  ceilingBytes?: number;
  /** The result store the translated files are read from (STORAGE_RESULT_ROOT). Needed by `getOutput` only. */
  resultStore?: FileStore;
}

export interface Intake {
  intakeFile(account: Account, input: IntakeFileInput): Promise<SubmittedJob>;
  /** The job of this account, or `job_not_found` (also for another account's job). */
  getStatus(account: Account, jobId: string): Promise<JobStatus>;
  /** The translated file of a succeeded job of this account: `job_not_found`, or `output_not_ready` before success. */
  getOutput(account: Account, jobId: string): Promise<JobOutput>;
}

const DEFAULT_CEILING_BYTES = 26214400;

export function createIntake(deps: IntakeDeps): Intake {
  const ceilingBytes = deps.ceilingBytes ?? DEFAULT_CEILING_BYTES;
  return {
    async intakeFile(account, input) {
      await assertNotBlocked(deps.db, account.accountId);
      const gateInput = {
        stream: input.stream,
        declaredName: input.declaredName,
        ...(input.declaredType ? { declaredType: input.declaredType } : {}),
      };
      const bytes = await readUpload({ ceilingBytes }, gateInput);
      // Phase 1, identity: a key already used is answered from the bytes and the key alone (a job with the same content
      // and languages: its ids; anything else: idempotency_conflict). No plan, language, engine or store call is made,
      // so none of them can hang, fail or hide the answer.
      if (typeof input.idempotencyKey === 'string' && input.idempotencyKey.length > 0) {
        const earlier = await replayOf(deps.db, account.accountId, { sha256: contentSha256(bytes) }, input, input.idempotencyKey);
        if (earlier !== undefined) return earlier;
      }
      // Phase 2, admission of a new job: plan size before parsing, languages, storage, then the transaction. This is the
      // one choke point for a request that lost a race: on ANY refusal anywhere in admission, the key is looked up once
      // more. A matching job that committed meanwhile answers; another request under the key is idempotency_conflict;
      // with nothing committed the original refusal stands.
      try {
        const released = await releaseBytes({ plans: deps.plans }, account.accountId, gateInput, bytes);
        return await submitTranslation(deps, account.accountId, released, input, input.idempotencyKey);
      } catch (refusal) {
        if (typeof input.idempotencyKey !== 'string' || input.idempotencyKey.length === 0) throw refusal;
        let committed: SubmittedJob | undefined;
        try {
          committed = await replayOf(deps.db, account.accountId, { sha256: contentSha256(bytes) }, input, input.idempotencyKey);
        } catch (lookup) {
          if (lookup instanceof IntakeError) throw lookup;
        }
        if (committed !== undefined) return committed;
        throw refusal;
      }
    },
    getStatus: (account, jobId) => readStatus(deps.db, account.accountId, jobId),
    getOutput: (account, jobId) => readOutput(deps.db, deps.resultStore, account.accountId, jobId),
  };
}
