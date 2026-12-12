import { createDocument } from './document';
import type { BlockInput, Document, DocumentMeta, ProtectedSpan, Timing } from './document';
import { DocumentModelError } from './errors';
import { assertDense } from './json';
import type { JsonValue } from './json';

/**
 * Mapping between a Document and the rows of the `documents` and `blocks` tables. The package holds no database
 * client; the caller runs the SQL. Columns:
 *
 *   documents.meta            <- DocumentRow.meta
 *   blocks.position           <- BlockRow.position (0..n-1 in document order)
 *   blocks.block_key          <- BlockRow.blockKey (the block id; blocks.id stays a database uuid)
 *   blocks.kind               <- BlockRow.kind
 *   blocks.source_text        <- BlockRow.sourceText
 *   blocks.locator            <- BlockRow.locator (jsonb)
 *   blocks.timing             <- BlockRow.timing (jsonb, NULL when untimed)
 *   blocks.protected_spans    <- BlockRow.protectedSpans (jsonb array)
 *   blocks.translations       <- BlockRow.translations (jsonb object, language -> text)
 */
export interface DocumentRow {
  meta: DocumentMeta;
}

export interface BlockRow {
  position: number;
  blockKey: string;
  kind: string;
  sourceText: string;
  locator: JsonValue;
  timing: Timing | null;
  protectedSpans: ProtectedSpan[];
  translations: Record<string, string>;
}

export function toRows(document: Document): { document: DocumentRow; blocks: BlockRow[] } {
  return {
    document: { meta: JSON.parse(JSON.stringify(document.meta)) as DocumentMeta },
    blocks: document.blocks.map((block, position) => ({
      position,
      blockKey: block.id,
      kind: block.kind,
      sourceText: block.text,
      locator: JSON.parse(JSON.stringify(block.locator)) as JsonValue,
      timing: block.timing ? { startMs: block.timing.startMs, endMs: block.timing.endMs } : null,
      protectedSpans: block.protectedSpans.map((s) => ({ start: s.start, end: s.end })),
      translations: { ...block.translations },
    })),
  };
}

/** Rebuilds the document from the rows of one document, in any order; positions must be exactly 0..n-1. */
export function fromRows(document: DocumentRow, rows: readonly BlockRow[]): Document {
  assertDense(rows, 'invalid_rows');
  const ordered = [...rows].sort((a, b) => a.position - b.position);
  ordered.forEach((row, index) => {
    if (row.position !== index) throw new DocumentModelError('invalid_rows', `position ${row.position} at index ${index}`);
  });
  const blocks: BlockInput[] = ordered.map((row) => {
    const block: BlockInput = {
      id: row.blockKey,
      kind: row.kind,
      text: row.sourceText,
      locator: row.locator,
      protectedSpans: row.protectedSpans,
      translations: row.translations,
    };
    if (row.timing !== null && row.timing !== undefined) block.timing = row.timing;
    return block;
  });
  return createDocument({ meta: document.meta, blocks });
}
