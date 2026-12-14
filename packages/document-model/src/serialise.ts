import { createDocument } from './document';
import type { Document, DocumentMeta, Timing, ProtectedSpan } from './document';
import { DocumentModelError } from './errors';
import type { JsonValue } from './json';

export const SERIALISED_VERSION = 1;

export interface SerialisedBlock {
  id: string;
  kind: string;
  text: string;
  timing?: Timing;
  locator: JsonValue;
  protectedSpans: ProtectedSpan[];
  translations: Record<string, string>;
}

export interface SerialisedDocument {
  version: typeof SERIALISED_VERSION;
  meta: DocumentMeta;
  blocks: SerialisedBlock[];
}

/** A plain JSON object that fromJSON reads back into a deep-equal document. */
export function toJSON(document: Document): SerialisedDocument {
  return {
    version: SERIALISED_VERSION,
    meta: JSON.parse(JSON.stringify(document.meta)) as DocumentMeta,
    blocks: document.blocks.map((block) => {
      const out: SerialisedBlock = {
        id: block.id,
        kind: block.kind,
        text: block.text,
        locator: JSON.parse(JSON.stringify(block.locator)) as JsonValue,
        protectedSpans: block.protectedSpans.map((s) => ({ start: s.start, end: s.end })),
        translations: { ...block.translations },
      };
      if (block.timing) out.timing = { startMs: block.timing.startMs, endMs: block.timing.endMs };
      return out;
    }),
  };
}

/** Reads what toJSON wrote (or its JSON.parse of a string). Every rule of createDocument applies. */
export function fromJSON(value: unknown): Document {
  if (typeof value !== 'object' || value === null) throw new DocumentModelError('invalid_document');
  const { version, meta, blocks } = value as Record<string, unknown>;
  if (version !== SERIALISED_VERSION) throw new DocumentModelError('unsupported_version', String(version));
  return createDocument({ meta: meta as DocumentMeta, blocks: blocks as never });
}
