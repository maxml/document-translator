import type { Document } from '@document-translator/document-model';

/** A file offered to a format: its bytes, and what the sender called it. */
export interface FormatInput {
  readonly bytes: Uint8Array;
  /** The file name as sent, for example `README.md`. Only used to recognise the format. */
  readonly name?: string;
  readonly mimeType?: string;
}

export interface FromDocumentOptions {
  /** The target language to write. Absent: the source text is written, which gives back the input bytes. */
  readonly language?: string;
}

/**
 * One file format. A format is one directory under src/adapters/<id>/ whose index.ts exports `adapter`;
 * the generated barrel finds it, nothing else is edited by hand.
 */
export interface FormatAdapter {
  readonly id: string;
  /** True when this adapter reads the file. Must not throw and must not parse the whole file. */
  detect(input: FormatInput): boolean;
  /** Reads the file into the one internal structure. Throws FormatError for a file it refuses. */
  toDocument(input: FormatInput): Document;
  /** Writes a document this adapter read back to bytes, with the translations of `options.language` in place of the source text. */
  fromDocument(document: Document, options?: FromDocumentOptions): Uint8Array;
  /** Ids of the formats this adapter can write. */
  readonly exportsTo: readonly string[];
}
