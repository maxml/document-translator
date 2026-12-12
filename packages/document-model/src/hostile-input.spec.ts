import { describe, expect, it } from '@jest/globals';
import { createDocument, DocumentModelError, fromJSON, fromRows, toJSON, toRows, translationOf } from './index';
import { attachTranslation } from './unchecked';

const meta = { format: 'markdown' };
const base = { id: 'p', kind: 'paragraph', text: 'Hello', locator: 1 as unknown };

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof DocumentModelError) return err.code;
    throw err;
  }
  return 'no error';
}

const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('opaque JSON keys are data', () => {
  const keys = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'];

  it('locator and adapter keys survive construction, JSON and rows, nested too', () => {
    for (const key of keys) {
      const locator = JSON.parse(`{"${key}":{"line":7,"deep":{"${key}":[1,{"${key}":2}]}},"offset":2}`);
      const adapter = JSON.parse(`{"${key}":{"a":1},"keep":true}`);
      const doc = createDocument({ meta: { ...meta, adapter }, blocks: [{ ...base, locator }] });
      const loc = doc.blocks[0]!.locator as Record<string, unknown>;
      expect(Object.keys(loc).sort()).toEqual([key, 'offset'].sort());
      expect(Object.getPrototypeOf(loc)).toBe(Object.prototype);
      expect(Object.keys(doc.meta.adapter as object).sort()).toEqual([key, 'keep'].sort());
      const expected = JSON.stringify(locator);
      expect(JSON.stringify(doc.blocks[0]!.locator)).toBe(expected);
      expect(JSON.stringify(toJSON(doc).blocks[0]!.locator)).toBe(expected);
      expect(JSON.stringify(toRows(doc).blocks[0]!.locator)).toBe(expected);
      const again = fromJSON(viaJson(toJSON(doc)));
      expect(JSON.stringify(again.blocks[0]!.locator)).toBe(expected);
      expect(JSON.stringify(again.meta.adapter)).toBe(JSON.stringify(adapter));
      const rows = toRows(doc);
      const fromR = fromRows(viaJson(rows.document) as never, viaJson(rows.blocks) as never);
      expect(JSON.stringify(fromR.blocks[0]!.locator)).toBe(expected);
      // translating a document that holds such keys still works
      const t = attachTranslation(doc, 'p', 'de', 'Hallo');
      expect(JSON.stringify(t.blocks[0]!.locator)).toBe(expected);
    }
  });
});

describe('an accepted target-language key keeps its translation', () => {
  it('every accepted key is an own string property after attach and every round trip', () => {
    const doc = createDocument({ meta, blocks: [base as never] });
    for (const lang of ['__proto__', 'constructor', 'prototype', 'toString']) {
      const t = attachTranslation(doc, 'p', lang, 'Hallo');
      expect(translationOf(t, 'p', lang)).toBe('Hallo');
      expect(Object.keys(t.blocks[0]!.translations)).toEqual([lang]);
      const json = viaJson(toJSON(t));
      expect(JSON.stringify((json as { blocks: { translations: unknown }[] }).blocks[0]!.translations)).toBe(JSON.stringify({ [lang]: 'Hallo' }));
      expect(translationOf(fromJSON(json), 'p', lang)).toBe('Hallo');
      const rows = viaJson(toRows(t)) as ReturnType<typeof toRows>;
      expect(translationOf(fromRows(rows.document, rows.blocks), 'p', lang)).toBe('Hallo');
      // a second attach keeps it
      expect(translationOf(attachTranslation(t, 'p', 'de', 'x'), 'p', lang)).toBe('Hallo');
    }
  });

  it('direct construction from parsed JSON keeps a __proto__ translation', () => {
    const translations = JSON.parse('{"__proto__":"Hallo","uk":"Privit"}');
    const doc = createDocument({ meta, blocks: [{ ...base, translations } as never] });
    expect(translationOf(doc, 'p', '__proto__')).toBe('Hallo');
    expect(Object.keys(doc.blocks[0]!.translations).sort()).toEqual(['__proto__', 'uk']);
  });

  it('a key that is not a valid language is refused at attach', () => {
    const doc = createDocument({ meta, blocks: [base as never] });
    expect(code(() => attachTranslation(doc, 'p', '', 'x'))).toBe('invalid_language');
    expect(code(() => attachTranslation(doc, 'p', 5 as never, 'x'))).toBe('invalid_language');
  });
});

describe('sparse arrays are refused', () => {
  it('holes in locator arrays, top level and nested', () => {
    expect(code(() => createDocument({ meta, blocks: [{ ...base, locator: new Array(1) }] }))).toBe('invalid_json');
    expect(code(() => createDocument({ meta, blocks: [{ ...base, locator: { a: [1, , 3] } }] }))).toBe('invalid_json');
    expect(code(() => createDocument({ meta: { ...meta, adapter: [, 1] as never }, blocks: [] }))).toBe('invalid_json');
  });

  it('holes in protected spans', () => {
    expect(code(() => createDocument({ meta, blocks: [{ ...base, protectedSpans: new Array(1) } as never] }))).toBe('invalid_span');
    // a hole after a valid span
    const spans = [{ start: 0, end: 2 }, , { start: 3, end: 4 }] as never;
    expect(code(() => createDocument({ meta, blocks: [{ ...base, protectedSpans: spans } as never] }))).toBe('invalid_span');
  });

  it('holes in the block list', () => {
    expect(code(() => createDocument({ meta, blocks: new Array(1) }))).toBe('invalid_block');
    expect(code(() => createDocument({ meta, blocks: [base as never, , base as never] }))).toBe('invalid_block');
  });

  it('holes at fromJSON and fromRows', () => {
    const doc = createDocument({ meta, blocks: [base as never] });
    const json = toJSON(doc);
    expect(code(() => fromJSON({ ...json, blocks: [{ ...json.blocks[0], locator: new Array(1) }] }))).toBe('invalid_json');
    expect(code(() => fromJSON({ ...json, blocks: [{ ...json.blocks[0], protectedSpans: new Array(1) }] }))).toBe('invalid_span');
    expect(code(() => fromJSON({ ...json, blocks: new Array(1) }))).toBe('invalid_block');
    const rows = toRows(doc);
    expect(code(() => fromRows(rows.document, new Array(1) as never))).toBe('invalid_rows');
    expect(code(() => fromRows(rows.document, [{ ...rows.blocks[0]!, protectedSpans: new Array(1) as never }]))).toBe('invalid_span');
    expect(code(() => fromRows(rows.document, [{ ...rows.blocks[0]!, locator: new Array(1) as never }]))).toBe('invalid_json');
  });
});
