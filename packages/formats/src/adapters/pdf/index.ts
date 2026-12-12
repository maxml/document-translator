import { createDocument } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import type { FormatAdapter, FormatInput } from '../../port';

const EXTENSION = /\.pdf$/i;
const MIME_TYPE = 'application/pdf';
const HEADER = Buffer.from('%PDF-');
const EOF_MARKER = Buffer.from('%%EOF');
// The header may follow a few bytes of junk; the end marker may be followed by padding.
const HEADER_WINDOW = 1024;
const TAIL_WINDOW = 2048;

function hasHeader(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, HEADER_WINDOW)).includes(HEADER);
}

/**
 * The PDF format. This repository does not read or write PDF content: an existing engine does extraction and layout
 * (ADR 0023). The adapter only recognises the file and refuses one that is plainly not a complete PDF (no header, or no
 * end marker, which is what a truncated upload looks like); everything finer (a password, a missing text layer, a
 * damaged object) is told apart by the engine service, which has a PDF reader. The document of a PDF job has no blocks
 * when it is admitted: the strings the engine asks to have translated are the blocks, and they pass through the bridge.
 */
export const adapter: FormatAdapter = {
  id: 'pdf',
  detect(input: FormatInput): boolean {
    const mime = input.mimeType?.split(';')[0]?.trim().toLowerCase();
    return (
      (input.name !== undefined && EXTENSION.test(input.name)) ||
      mime === MIME_TYPE ||
      (input.bytes.length >= HEADER.length && hasHeader(input.bytes))
    );
  },
  toDocument(input: FormatInput) {
    const bytes = Buffer.from(input.bytes);
    if (bytes.length === 0 || !hasHeader(bytes)) throw new FormatError('pdf_corrupt', 'The file has no PDF header.');
    if (!bytes.subarray(Math.max(0, bytes.length - TAIL_WINDOW)).includes(EOF_MARKER)) {
      throw new FormatError('pdf_corrupt', 'The file ends before the end of a PDF.');
    }
    return createDocument({ meta: { format: 'pdf' }, blocks: [] });
  },
  fromDocument(): Uint8Array {
    throw new FormatError('pdf_output_invalid', 'A PDF is written by the engine, not from the document.');
  },
  exportsTo: ['pdf'],
};
