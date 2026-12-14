import { describe, expect, it } from '@jest/globals';
import { splitDocument } from './index';
import { blockWith, documentOf, generateDocument } from './test-support';

const shape = (units: ReturnType<typeof splitDocument>): unknown => units.map((u) => [u.id, u.blockId, u.index, u.start, u.end]);

describe('unit ids', () => {
  it('unit ids are stable for the same document and settings', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const a = splitDocument(generateDocument(seed));
      const b = splitDocument(generateDocument(seed));
      expect(shape(a)).toEqual(shape(b));
      expect(new Set(a.map((u) => u.id)).size).toBe(a.length);
    }
  });

  it('change when the settings or the text change', () => {
    const doc = documentOf([blockWith('0', 'paragraph', ['One sentence here. Another one follows. '.repeat(10)])]);
    const base = splitDocument(doc);
    expect(shape(splitDocument(doc, { maxChars: 60 }))).not.toEqual(shape(base));
    const other = documentOf([blockWith('0', 'paragraph', ['One sentence here. Another one follows! '.repeat(10)])]);
    expect(splitDocument(other).map((u) => u.id)).not.toEqual(base.map((u) => u.id));
  });
});
