import { describe, expect, it } from '@jest/globals';
import { Document, createDocument, DocumentModelError } from './index';

const meta = { format: 'test' };
const ok = { id: 'a', kind: 'paragraph', text: 'Hello', locator: { line: 1 } };

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof DocumentModelError) return err.code;
    throw err;
  }
  return 'no error';
}

describe('document construction', () => {
  it('an invalid document cannot be constructed', () => {
    expect(code(() => createDocument({ meta, blocks: [ok, { ...ok }] }))).toBe('duplicate_block_id');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, kind: 'footnote' }] }))).toBe('unknown_block_kind');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, kind: undefined as never }] }))).toBe('unknown_block_kind');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, locator: undefined }] }))).toBe('missing_locator');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, locator: null }] }))).toBe('missing_locator');
    const { locator: _omitted, ...noLocator } = ok;
    expect(code(() => createDocument({ meta, blocks: [noLocator as never] }))).toBe('missing_locator');
    expect(code(() => createDocument({ meta: { format: '' }, blocks: [] }))).toBe('invalid_meta');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, locator: { f: () => 1 } }] }))).toBe('invalid_json');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, locator: { n: NaN } }] }))).toBe('invalid_json');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, text: 3 as never }] }))).toBe('invalid_block');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, protectedSpans: [{ start: 0, end: 99 }] }] }))).toBe('invalid_span');
    expect(code(() => createDocument({ meta, blocks: [{ ...ok, protectedSpans: [{ start: 0, end: 3 }, { start: 2, end: 4 }] }] }))).toBe('invalid_span');
  });

  it('the constructor is the only way to obtain a document', () => {
    const forged = (): unknown => new (Document as unknown as new (...a: unknown[]) => Document)(Symbol('x'), meta, []);
    expect(code(forged)).toBe('invalid_document');
    expect(code(() => new (Document as unknown as new () => Document)())).toBe('invalid_document');
    const doc = createDocument({ meta, blocks: [ok] });
    expect(doc).toBeInstanceOf(Document);
    expect(Object.isFrozen(doc)).toBe(true);
    expect(Object.isFrozen(doc.blocks[0])).toBe(true);
    expect(Object.isFrozen(doc.blocks[0]!.locator)).toBe(true);
  });

  it('does not alias the caller input', () => {
    const locator = { line: 1 };
    const doc = createDocument({ meta, blocks: [{ ...ok, locator }] });
    locator.line = 2;
    expect(doc.blocks[0]!.locator).toEqual({ line: 1 });
  });

  it('error entries carry a message and a next step', () => {
    try {
      createDocument({ meta, blocks: [ok, ok] });
    } catch (err) {
      expect((err as DocumentModelError).next_step).toMatch(/deriveBlockId/);
    }
  });
});
