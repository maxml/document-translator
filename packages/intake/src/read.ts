import { Readable } from 'node:stream';
import type { DbClient } from '@document-translator/db';
import { fromRows } from '@document-translator/document-model';
import { registry } from '@document-translator/formats';
import { IntakeError } from './errors';

export interface JobStatus {
  jobId: string;
  /** The upload this job was admitted with. */
  uploadId: string | null;
  state: string;
  errorCode: string | null;
  sourceLanguage: string | null;
  targetLanguage: string;
  deadlineAt: Date;
  createdAt: Date;
}

export interface JobOutput {
  /** The translated file, written in the format of the upload. */
  stream: Readable;
  /** A name for the download, built from the target language; the sender's file name is not kept. */
  name: string;
  size: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// File name extension by format id; a format without an entry is named `.txt`.
const EXTENSIONS: Readonly<Record<string, string>> = { markdown: 'md' };

interface JobRow {
  job_id: string;
  upload_id: string | null;
  detected_type: string | null;
  state: string;
  error_code: string | null;
  source_language: string | null;
  target_language: string;
  deadline_at: Date;
  created_at: Date;
}

// The only query that reads a job for a caller: the account is part of the condition, so the job of another
// account and a missing job are the same answer.
async function ownJob(db: DbClient, accountId: string, jobId: string): Promise<JobRow> {
  if (typeof jobId !== 'string' || !UUID.test(jobId)) throw new IntakeError('job_not_found');
  const rows = (await db.$queryRaw`
    SELECT j.id AS job_id, u.id AS upload_id, u.detected_type, j.state, j.error_code, j.source_language,
           j.target_language, j.deadline_at, j.created_at
      FROM jobs j LEFT JOIN uploads u ON u.job_id = j.id
     WHERE j.id = ${jobId}::uuid AND j.account_id = ${accountId}::uuid`) as JobRow[];
  if (rows[0] === undefined) throw new IntakeError('job_not_found');
  return rows[0];
}

export async function readStatus(db: DbClient, accountId: string, jobId: string): Promise<JobStatus> {
  const job = await ownJob(db, accountId, jobId);
  return {
    jobId: job.job_id,
    uploadId: job.upload_id,
    state: job.state,
    errorCode: job.error_code,
    sourceLanguage: job.source_language,
    targetLanguage: job.target_language,
    deadlineAt: job.deadline_at,
    createdAt: job.created_at,
  };
}

export async function readOutput(db: DbClient, accountId: string, jobId: string): Promise<JobOutput> {
  const job = await ownJob(db, accountId, jobId);
  if (job.state !== 'succeeded') throw new IntakeError('output_not_ready');
  const documents = (await db.$queryRaw`SELECT id, meta FROM documents WHERE job_id = ${job.job_id}::uuid`) as Array<{
    id: string;
    meta: any;
  }>;
  const document = documents[0];
  if (document === undefined) throw new IntakeError('output_not_ready');
  const blocks = (await db.$queryRaw`
    SELECT position, block_key, kind, source_text, locator, timing, protected_spans, translations
      FROM blocks WHERE document_id = ${document.id}::uuid ORDER BY position`) as any[];
  const model = fromRows(
    { meta: document.meta },
    blocks.map((b) => ({
      position: Number(b.position),
      blockKey: b.block_key,
      kind: b.kind,
      sourceText: b.source_text,
      locator: b.locator,
      timing: b.timing,
      protectedSpans: b.protected_spans,
      translations: b.translations,
    })),
  );
  const bytes = Buffer.from(registry.write(model, { language: job.target_language }));
  const extension = EXTENSIONS[job.detected_type ?? ''] ?? 'txt';
  return {
    stream: Readable.from(bytes),
    name: `translated-${job.target_language}.${extension}`,
    size: bytes.length,
  };
}
