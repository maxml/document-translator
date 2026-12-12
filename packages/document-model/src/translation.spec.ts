import { describe, expect, it } from '@jest/globals';
import { createDocument, DocumentModelError, translationOf } from './index';
import { attachTranslation } from './unchecked';

const doc = createDocument({
  meta: { format: 'test' },
  blocks: [
    { id: 'p', kind: 'paragraph', text: 'Hello', locator: 1 },
    { id: 'c', kind: 'code', text: 'x = 1', locator: 2 },
    { id: 'q', kind: 'paragraph', text: 'World', locator: 3 },
  ],
});

describe('attaching a translation', () => {
  it('attaching a translation leaves the source and other languages untouched', () => {
    const uk = attachTranslation(doc, 'p', 'uk', 'Privit');
    const both = attachTranslation(uk, 'p', 'de', 'Hallo');
    expect(both.block('p')!.text).toBe('Hello');
    expect(both.block('p')!.translations).toEqual({ uk: 'Privit', de: 'Hallo' });
    expect(translationOf(both, 'p', 'uk')).toBe('Privit');
    expect(both.block('q')).toEqual(doc.block('q'));
    expect(both.blocks.map((b) => b.id)).toEqual(['p', 'c', 'q']);
    // the input documents are untouched
    expect(doc.block('p')!.translations).toEqual({});
    expect(uk.block('p')!.translations).toEqual({ uk: 'Privit' });
    // the same language is replaced, not appended
    expect(attachTranslation(both, 'p', 'uk', 'Vitaiu').block('p')!.translations).toEqual({ uk: 'Vitaiu', de: 'Hallo' });
  });

  it('refuses a block that is not translatable, an unknown block and a bad language', () => {
    const code = (fn: () => unknown): string => {
      try {
        fn();
      } catch (e) {
        return (e as DocumentModelError).code;
      }
      return 'no error';
    };
    expect(code(() => attachTranslation(doc, 'c', 'uk', 'x'))).toBe('not_translatable');
    expect(code(() => attachTranslation(doc, 'nope', 'uk', 'x'))).toBe('unknown_block');
    expect(code(() => attachTranslation(doc, 'p', '', 'x'))).toBe('invalid_language');
    expect(code(() => attachTranslation(doc, 'p', 'uk', 5 as never))).toBe('invalid_translation');
  });

  it('a language named like an object property is stored as data', () => {
    const t = attachTranslation(doc, 'p', 'constructor', 'x');
    expect(translationOf(t, 'p', 'constructor')).toBe('x');
    expect(translationOf(doc, 'p', 'constructor')).toBeUndefined();
    expect(translationOf(doc, 'p', 'toString')).toBeUndefined();
  });
});
