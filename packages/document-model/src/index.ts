// Public surface of the document-model package: the one internal shape every format converts into.
// Everything after parsing (translation units, the numbers-and-identifiers check, the glossary, the improvement
// stage) works on a Document and knows nothing about the file format. This package has no dependency on a
// format library, the database client or NestJS.
//
// Build:      createDocument({ meta, blocks }) is the only way to get a Document; it refuses duplicate block ids,
//             unknown kinds, blocks without a locator, bad timing and bad protected spans. deriveBlockId gives the
//             content-derived ids an adapter should use.
// Read text:  translatableBlocks(document) is the only source of text to translate; code blocks are left out.
// Write back: a translation enters a document only as an AcceptedTranslation (packages/accepted-translation). The raw
//             attachTranslation(document, blockId, language, text) is exported only from the subpath
//             `@document-translator/document-model/unchecked`; the source text is never changed. A block's locator is opaque here: only the adapter that wrote it reads it.
// Store:      toJSON / fromJSON for a JSON value, toRows / fromRows for the documents and blocks tables.
// Inline code and link targets stay inside the block text; the adapter marks them with protectedSpans.
export { BLOCK_KINDS, Document, createDocument, isBlockKind } from './document';
export type { Block, BlockInput, BlockKind, DocumentInput, DocumentMeta, ProtectedSpan, Timing } from './document';
export { deriveBlockId } from './block-id';
export { translatableBlocks } from './translatable';
export { translationOf } from './translation';
export { SERIALISED_VERSION, fromJSON, toJSON } from './serialise';
export type { SerialisedBlock, SerialisedDocument } from './serialise';
export { fromRows, toRows } from './persist';
export type { BlockRow, DocumentRow } from './persist';
export { DocumentModelError, documentModelMessages } from './errors';
export type { DocumentModelErrorCode } from './errors';
export type { JsonValue } from './json';
