// Public surface of the formats package: detect, read and write a file by format id.
//   readDocument({ bytes, name }) -> Document        (intake: the upload becomes the one internal structure)
//   writeDocument(document, { language }) -> bytes   (translation stage: the translated document back in the user's format)
// Adding a format: add a directory src/adapters/<id>/ whose index.ts exports `adapter`, then run node tools/gen/all.mjs.
import type { Document } from '@document-translator/document-model';
import { formatAdapters } from './generated/adapters';
import { createRegistry } from './registry';
import type { FormatAdapter, FormatInput, FromDocumentOptions } from './port';

export const registry = createRegistry(formatAdapters.map((entry) => (entry.module as { adapter: FormatAdapter }).adapter));

export function readDocument(input: FormatInput): Document {
  return registry.read(input);
}

export function writeDocument(document: Document, options?: FromDocumentOptions): Uint8Array {
  return registry.write(document, options);
}

export function acceptedFormats(): readonly string[] {
  return registry.ids();
}

export { createRegistry } from './registry';
export type { FormatRegistry } from './registry';
export { FormatError } from './errors';
export type { FormatErrorCode } from './errors';
export type { FormatAdapter, FormatInput, FromDocumentOptions } from './port';
export { runConformanceSuite } from './conformance';
export type { ConformanceFixtures } from './conformance';
