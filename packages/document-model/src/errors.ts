export type DocumentModelErrorCode =
  | 'invalid_document'
  | 'invalid_meta'
  | 'invalid_block'
  | 'duplicate_block_id'
  | 'unknown_block_kind'
  | 'missing_locator'
  | 'invalid_json'
  | 'invalid_timing'
  | 'timing_out_of_order'
  | 'invalid_span'
  | 'invalid_language'
  | 'invalid_translation'
  | 'unknown_block'
  | 'not_translatable'
  | 'invalid_rows'
  | 'unsupported_version';

export class DocumentModelError extends Error {
  readonly code: DocumentModelErrorCode;
  readonly next_step: string;

  constructor(code: DocumentModelErrorCode, detail?: string) {
    const entry = documentModelMessages[code];
    super(detail ? `${entry.message} (${detail})` : entry.message);
    this.name = 'DocumentModelError';
    this.code = code;
    this.next_step = entry.next_step;
  }
}

export const documentModelMessages: Record<DocumentModelErrorCode, { message: string; next_step: string }> = {
  invalid_document: {
    message: 'The document is not an object with meta and a list of blocks.',
    next_step: 'Build the document from a meta object and an array of blocks.',
  },
  invalid_meta: {
    message: 'The document meta has no format name or a field of the wrong type.',
    next_step: 'Give meta a non-empty format and string language fields.',
  },
  invalid_block: {
    message: 'A block is not an object with a string id, a string text and a kind.',
    next_step: 'Give every block an id, a kind, a text and a locator.',
  },
  duplicate_block_id: {
    message: 'Two blocks of the document have the same id.',
    next_step: 'Derive block ids with deriveBlockId from the block position and text so they cannot collide.',
  },
  unknown_block_kind: {
    message: 'A block has a kind that is not one of the block kinds.',
    next_step: 'Use one of BLOCK_KINDS; use other for anything the list does not name.',
  },
  missing_locator: {
    message: 'A block has no locator.',
    next_step: 'Give every block the locator its adapter needs to write a translation back.',
  },
  invalid_json: {
    message: 'A value that must be plain JSON holds something else (undefined, NaN, a function, a cycle or a class instance).',
    next_step: 'Keep locators and adapter data to plain JSON values.',
  },
  invalid_timing: {
    message: 'The timing of a block is not two non-negative whole milliseconds with the end not before the start.',
    next_step: 'Give timing as { startMs, endMs } with 0 <= startMs <= endMs.',
  },
  timing_out_of_order: {
    message: 'A timed block starts before the timed block that precedes it.',
    next_step: 'Order timed blocks by start time.',
  },
  invalid_span: {
    message: 'A protected span is outside the block text, empty, or overlaps or precedes the previous span.',
    next_step: 'Give spans as sorted, non-overlapping { start, end } offsets into the text.',
  },
  invalid_language: {
    message: 'The target language is not a non-empty string.',
    next_step: 'Pass a language tag such as uk.',
  },
  invalid_translation: {
    message: 'The translation is not a string.',
    next_step: 'Pass the translated text as a string.',
  },
  unknown_block: {
    message: 'The document has no block with that id.',
    next_step: 'Take block ids from the document.',
  },
  not_translatable: {
    message: 'The block is not translatable, so it takes no translation.',
    next_step: 'Attach translations only to blocks listed by translatableBlocks.',
  },
  invalid_rows: {
    message: 'The stored rows do not form a document: positions are not 0..n-1 without gaps or the row fields are malformed.',
    next_step: 'Load all blocks of one document and pass them with their positions.',
  },
  unsupported_version: {
    message: 'The serialised document has a version this code does not read.',
    next_step: 'Convert the document with the code version that wrote it.',
  },
};
