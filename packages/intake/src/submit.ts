import { Readable } from 'node:stream';
import { AuthError } from '@document-translator/auth';
import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import { toRows } from '@document-translator/document-model';
import { admitJob, storeLimits } from '@document-translator/plans';
import type { Plans, Queryable } from '@document-translator/plans';
import type { Queue } from '@document-translator/queue';
import { newStorageKey } from '@document-translator/storage';
import type { FileStore } from '@document-translator/storage';
import { IntakeError } from './errors';
import { assertWithinPlan, checkPlanSize } from './release/gate';
import type { ReleasedFile } from './release/gate';

// submitTranslation admits the job under the account's translations-at-once limit and reads the account's plan
// through limitsFor of the plans package.
export const planLimitEnforcer = {
  id: 'submit-translation',
  limit: 'translations_at_once',
  reader: 'limitsFor',
} as const;

export interface LanguageEntry {
  code: string;
  targets: readonly string[];
}

export interface SubmitDeps {
  db: DbClient;
  queue: Pick<Queue, 'enqueue'>;
  store: FileStore;
  plans: Pick<Plans, 'limitsFor'>;
  /** `pdfJobDeadlineS` and the page ceiling are read for a PDF only. */
  deadlines: Pick<Deadlines, 'textJobDeadlineS'> & Partial<Pick<Deadlines, 'pdfJobDeadlineS'>> & { base?: Pick<Deadlines['base'], 'PAGE_CEILING'> };
  languages(): Promise<readonly LanguageEntry[]>;
}

export interface TranslationRequest {
  targetLanguage: string;
  sourceLanguage?: string | undefined;
}

export interface SubmittedJob {
  jobId: string;
  uploadId: string;
  /** False when the same key and request had already created this job. */
  created: boolean;
}

type Tx = Parameters<Parameters<DbClient['$transaction']>[0]>[0];

function asQueryable(tx: Tx): Queryable {
  return {
    query: async (text: string, values: unknown[] = []) => ({
      rows: (await tx.$queryRawUnsafe(text, ...values)) as any[],
    }),
  };
}

export async function assertNotBlocked(
  q: { $queryRaw: DbClient['$queryRaw'] },
  accountId: string,
): Promise<void> {
  const rows = (await q.$queryRaw`SELECT blocked_at FROM accounts WHERE id = ${accountId}::uuid`) as Array<{
    blocked_at: Date | null;
  }>;
  if (rows.length === 0 || rows[0]!.blocked_at !== null) {
    throw new AuthError('account_blocked');
  }
}

/**
 * The job an earlier request with this key created, with the upload it was admitted with, or undefined when the
 * key is new. The same key with another file or another language pair is a conflict.
 */
export async function replayOf(
  q: { $queryRaw: DbClient['$queryRaw'] },
  accountId: string,
  released: Pick<ReleasedFile, 'sha256'>,
  request: TranslationRequest,
  idempotencyKey: string,
): Promise<SubmittedJob | undefined> {
  const earlier = (await q.$queryRaw`
    SELECT j.id AS job_id, j.upload_content_hash, j.target_language, j.source_language, u.id AS upload_id
      FROM jobs j LEFT JOIN uploads u ON u.job_id = j.id
     WHERE j.account_id = ${accountId}::uuid AND j.idempotency_key = ${idempotencyKey}`) as Array<{
    job_id: string;
    upload_content_hash: string | null;
    target_language: string;
    source_language: string | null;
    upload_id: string | null;
  }>;
  const found = earlier[0];
  if (found === undefined) return undefined;
  const same =
    found.upload_content_hash === released.sha256 &&
    found.target_language === request.targetLanguage &&
    found.source_language === (request.sourceLanguage ?? null);
  if (!same) throw new IntakeError('idempotency_conflict');
  return { jobId: found.job_id, uploadId: found.upload_id ?? '', created: false };
}

async function checkLanguages(deps: SubmitDeps, request: TranslationRequest): Promise<void> {
  const { targetLanguage, sourceLanguage } = request;
  if (typeof targetLanguage !== 'string' || targetLanguage.length === 0) {
    throw new IntakeError('invalid_intake_request', 'The target language is missing.');
  }
  // Detection of the source language is not in this delivery: a job without one would fail later in prepare.
  if (typeof sourceLanguage !== 'string' || sourceLanguage.length === 0) {
    throw new IntakeError('source_language_required');
  }
  const languages = await deps.languages();
  if (!languages.some((entry) => entry.targets.includes(targetLanguage))) {
    throw new IntakeError('unsupported_language');
  }
  if (sourceLanguage === targetLanguage) throw new IntakeError('same_language');
  const source = languages.find((entry) => entry.code === sourceLanguage);
  if (source === undefined || !source.targets.includes(targetLanguage)) {
    throw new IntakeError('unsupported_language');
  }
}

/**
 * Stores the released file, then in one READ COMMITTED transaction admits the job, writes the upload row, the job
 * row with its limits and deadline, the document and its blocks, and enqueues the job's first item (`prepare`).
 * A refusal at any step leaves no job, no document and no queue item, and the stored file is deleted again.
 */
export async function submitTranslation(
  deps: SubmitDeps,
  accountId: string,
  released: ReleasedFile,
  request: TranslationRequest,
  idempotencyKey: string,
): Promise<SubmittedJob> {
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
    throw new IntakeError('invalid_intake_request', 'The request key is missing.');
  }
  // A request already accepted under this key is answered first: it needs no new storage and none of the rules that
  // admit a new job, so a full store or a changed plan cannot fail it.
  const replayed = await replayOf(deps.db, accountId, released, request, idempotencyKey);
  if (replayed !== undefined) return replayed;
  // An account without a plan row, or a file over its plan's size, is refused before any byte is stored. The check
  // inside the admission transaction below decides, against the limits the job is recorded with.
  const key = newStorageKey();
  // A refusal here is resolved by the one wrapper around the whole admission phase in index.ts (replay or conflict).
  await deps.plans.limitsFor(accountId);
  await checkPlanSize(deps.plans, accountId, released);
  await checkLanguages(deps, request);
  const stored = await deps.store.put(key, Readable.from(released.bytes), { declaredSize: released.size });
  if (stored.sha256 !== released.sha256 || stored.size !== released.size) {
    await deps.store.delete(key);
    throw new Error('the stored file does not match the released file');
  }
  let outcome: SubmittedJob;
  try {
    outcome = await deps.db.$transaction(
      async (tx) => {
        await assertNotBlocked(tx, accountId);
        // One submission of an account at a time: the idempotency lookup and the admission count both rely on it.
        await tx.$queryRaw`SELECT public.lock_account_for_admission(${accountId}::uuid)`;
        const again = await replayOf(tx, accountId, released, request, idempotencyKey);
        if (again !== undefined) return again;

        const limits = await admitJob(asQueryable(tx), accountId);
        // The size is checked against the same limits snapshot that storeLimits writes for this job.
        assertWithinPlan(released, limits);
        // A PDF's page count is known only to the engine service, so its job deadline is the one of the largest
        // admissible document; the run itself is bounded by the deadline of its real page count.
        const isPdf = released.formatId === 'pdf';
        const jobSeconds = isPdf
          ? deps.deadlines.pdfJobDeadlineS!(deps.deadlines.base!.PAGE_CEILING)
          : deps.deadlines.textJobDeadlineS(released.size);
        const deadlineAt = new Date(Date.now() + jobSeconds * 1000);
        const sourceLanguage = request.sourceLanguage ?? null;
        const jobRows = (await tx.$queryRaw`
          INSERT INTO jobs (account_id, idempotency_key, upload_content_hash, source_language,
                            source_language_origin, target_language, deadline_at)
          VALUES (${accountId}::uuid, ${idempotencyKey}, ${released.sha256}, ${sourceLanguage},
                  ${sourceLanguage === null ? null : 'user'}, ${request.targetLanguage}, ${deadlineAt}::timestamptz)
          RETURNING id`) as Array<{ id: string }>;
        const jobId = jobRows[0]!.id;
        await storeLimits(asQueryable(tx), jobId, limits);
        const uploadRows = (await tx.$queryRaw`
          INSERT INTO uploads (account_id, state, size, content_sha256, detected_type, storage_key, job_id)
          VALUES (${accountId}::uuid, 'released', ${released.size}, ${released.sha256}, ${released.formatId}, ${key.value}, ${jobId}::uuid)
          RETURNING id`) as Array<{ id: string }>;

        const rows = toRows(released.document);
        const document = await tx.document.create({
          data: { jobId, meta: rows.document.meta as unknown as object },
          select: { id: true },
        });
        await tx.block.createMany({
          data: rows.blocks.map((block) => ({
            documentId: document.id,
            position: block.position,
            kind: block.kind,
            sourceText: block.sourceText,
            blockKey: block.blockKey,
            locator: block.locator as object,
            ...(block.timing === null ? {} : { timing: block.timing as object }),
            protectedSpans: block.protectedSpans as unknown as object,
            translations: block.translations,
          })),
        });
        // The job leaves admission as `queued`: the database function has no direct received -> queued move, so it
        // passes through `checking` (the document is parsed and stored, which is the check). The prepare item names
        // the job only; the worker reads everything else from the rows written here.
        await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'checking', NULL::text)`;
        await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'queued', NULL::text)`;
        // `bytes` is the admitted size: the worker sizes the prepare deadline from it without any lookup.
        // A PDF has no blocks to split: its first item is the one run of the engine (`pdf-run`), which ends in the job's
        // output; every other format starts with `prepare`.
        await deps.queue.enqueue(tx, isPdf ? { kind: 'pdf-run', data: { jobId, bytes: released.size } } : { kind: 'prepare', data: { jobId, bytes: released.size } });
        return { jobId, uploadId: uploadRows[0]!.id, created: true };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  } catch (error) {
    await deps.store.delete(key);
    throw error;
  }
  if (!outcome.created) await deps.store.delete(key);
  return outcome;
}
