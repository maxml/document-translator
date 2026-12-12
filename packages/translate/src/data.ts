import { fromRows } from '@document-translator/document-model';
import type { BlockRow, Document, DocumentMeta } from '@document-translator/document-model';
import type { TxLike } from '@document-translator/ledger';

export interface JobRow {
  id: string;
  state: string;
  sourceLanguage: string | null;
  targetLanguage: string;
}

export async function loadJob(db: TxLike, jobId: string): Promise<JobRow | null> {
  const rows = (await db.$queryRaw`
    SELECT id::text AS "id", state, source_language AS "sourceLanguage", target_language AS "targetLanguage"
    FROM jobs WHERE id = ${jobId}::uuid`) as JobRow[];
  return rows[0] ?? null;
}

/** The size of the file the job was admitted with, from its upload row; null when the job has none. */
export async function uploadBytesOf(db: TxLike, jobId: string): Promise<number | null> {
  const rows = (await db.$queryRaw`SELECT size::float8 AS "size" FROM uploads WHERE job_id = ${jobId}::uuid`) as Array<{ size: number }>;
  return rows[0] === undefined ? null : Number(rows[0].size);
}

export interface StoredDocument {
  documentId: string;
  unitsComplete: boolean;
  outputKey: string | null;
  document: Document;
}

export async function loadDocument(db: TxLike, jobId: string): Promise<StoredDocument | null> {
  const docs = (await db.$queryRaw`
    SELECT id::text AS "id", units_complete AS "unitsComplete", output_key AS "outputKey", meta
    FROM documents WHERE job_id = ${jobId}::uuid`) as Array<{ id: string; unitsComplete: boolean; outputKey: string | null; meta: DocumentMeta }>;
  const doc = docs[0];
  if (doc === undefined) return null;
  const blocks = (await db.$queryRaw`
    SELECT position, block_key AS "blockKey", kind, source_text AS "sourceText", locator, timing,
           protected_spans AS "protectedSpans", translations
    FROM blocks WHERE document_id = ${doc.id}::uuid ORDER BY position`) as BlockRow[];
  return {
    documentId: doc.id,
    unitsComplete: doc.unitsComplete,
    outputKey: doc.outputKey,
    document: fromRows({ meta: doc.meta }, blocks),
  };
}

export interface UnitRow {
  id: string;
  position: number;
  resultText: string | null;
  flag: string | null;
  textSource: string | null;
}

export async function loadUnits(db: TxLike, documentId: string): Promise<UnitRow[]> {
  return (await db.$queryRaw`
    SELECT id::text AS "id", position, result_text AS "resultText", flag, text_source AS "textSource"
    FROM units WHERE document_id = ${documentId}::uuid ORDER BY position`) as UnitRow[];
}
