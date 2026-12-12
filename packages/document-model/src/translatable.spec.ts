import { describe, expect, it } from '@jest/globals';
import { BLOCK_KINDS, createDocument, translatableBlocks } from './index';
import { generateDocument } from './test-support';

describe('translatable blocks', () => {
  it('code blocks are not offered for translation', () => {
    const doc = createDocument({
      meta: { format: 'test' },
      blocks: BLOCK_KINDS.map((kind, i) => ({ id: `b${i}`, kind, text: `t${i}`, locator: i })),
    });
    const kinds = translatableBlocks(doc).map((b) => b.kind);
    expect(kinds).not.toContain('code');
    expect(kinds).toHaveLength(BLOCK_KINDS.length - 1);
    expect(doc.blocks.find((b) => b.kind === 'code')!.translatable).toBe(false);
    expect(translatableBlocks(doc).every((b) => b.translatable)).toBe(true);
  });

  it('holds for generated documents and keeps the order', () => {
    for (let seed = 0; seed < 100; seed++) {
      const doc = generateDocument(seed);
      const listed = translatableBlocks(doc);
      expect(listed.some((b) => b.kind === 'code')).toBe(false);
      expect(listed.map((b) => b.id)).toEqual(doc.blocks.filter((b) => b.kind !== 'code').map((b) => b.id));
    }
  });

  it('a code block cannot be built carrying a translation', () => {
    expect(() =>
      createDocument({ meta: { format: 'test' }, blocks: [{ id: 'c', kind: 'code', text: 'x', locator: 1, translations: { uk: 'y' } }] }),
    ).toThrow(/not translatable/);
  });
});
