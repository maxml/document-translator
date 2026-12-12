import { describe, expect, it } from '@jest/globals';
import { translatableBlocks } from '@document-translator/document-model';
import { splitDocument } from './index';
import { checkSplit } from './invariants';
import { PROPERTY_CLOSERS, blockWith, documentOf, generateDocument } from './test-support';

const SENTENCE = 'The quick brown fox jumps over the lazy dog today.';

describe('splitting', () => {
  it('unit texts concatenate to the translatable text and cuts follow the boundary order', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const doc = generateDocument(seed);
      const units = splitDocument(doc);
      expect(checkSplit(doc, units, 150)).toEqual([]);
      expect(units.map((u) => u.text).join('')).toBe(translatableBlocks(doc).map((b) => b.text).join(''));
    }
  });

  it('keeps the closing punctuation of a CJK sentence with that sentence', () => {
    const han = String.fromCodePoint(0x6587);
    const stop = String.fromCodePoint(0x3002);
    const text = `(${han.repeat(79)}${stop})${han.repeat(100)}`;
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', [text])]), { env: {} });
    expect(units[0]!.end).toBe(82);
    expect(units[0]!.text.endsWith(`${stop})`)).toBe(true);
    expect(units[1]!.text.startsWith(han)).toBe(true);
  });

  it('keeps a closing bracket of any kind (the review input: guillemets, angle and tortoise-shell brackets) with its sentence', () => {
    const han = String.fromCodePoint(0x6587);
    const stop = String.fromCodePoint(0x3002);
    const text = `${String.fromCodePoint(0x300a)}${han.repeat(79)}${stop}${String.fromCodePoint(0x300b)}${han.repeat(100)}`;
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', [text])]), { env: {} });
    expect(units[0]!.end).toBe(82);
    expect(units[0]!.text.endsWith(`${stop}${String.fromCodePoint(0x300b)}`)).toBe(true);
    expect(units[1]!.text.startsWith(han)).toBe(true);
  });

  it('keeps every Pe and Pf code point after a CJK terminator in the sentence it closes', () => {
    const han = String.fromCodePoint(0x6587);
    const stop = String.fromCodePoint(0x3002);
    expect(PROPERTY_CLOSERS.length).toBeGreaterThan(80);
    for (const closer of PROPERTY_CLOSERS) {
      const text = `${han.repeat(79)}${stop}${closer}${han.repeat(100)}`;
      const units = splitDocument(documentOf([blockWith('0', 'paragraph', [text])]), { env: {} });
      expect([closer, units[0]!.end]).toEqual([closer, 80 + closer.length]);
    }
  });

  it('sends an opening straight quote after a sentence end to the next sentence, and a closing one to the first', () => {
    const han = String.fromCodePoint(0x6587);
    const stop = String.fromCodePoint(0x3002);
    for (const quote of ['"', "'"]) {
      const opening = `${han.repeat(80)}${stop}${quote}${han.repeat(100)}${quote}`;
      const first = splitDocument(documentOf([blockWith('0', 'paragraph', [opening])]), { env: {} });
      expect(first[0]!.end).toBe(81);
      expect(first[1]!.text.startsWith(quote)).toBe(true);
      const closing = `${quote}${han.repeat(79)}${stop}${quote}${han.repeat(100)}`;
      const second = splitDocument(documentOf([blockWith('0', 'paragraph', [closing])]), { env: {} });
      expect(second[0]!.end).toBe(82);
      expect(second[0]!.text.endsWith(`${stop}${quote}`)).toBe(true);
    }
  });

  it('keeps the closing quotes of multi-sentence and nested quotations with their sentence (literal ends)', () => {
    const han = String.fromCodePoint(0x6587);
    const stop = String.fromCodePoint(0x3002);
    const firstEnd = (text: string): number => splitDocument(documentOf([blockWith('0', 'paragraph', [text])]), { env: {} })[0]!.end;
    for (const quote of ['"', "'"]) {
      expect(firstEnd(`${quote}${han.repeat(39)}${stop}${han.repeat(39)}${stop}${quote}${han.repeat(100)}`)).toBe(82);
    }
    expect(firstEnd(`"${'a'.repeat(38)}. ${'b'.repeat(38)}." ${'c'.repeat(100)}`)).toBe(82);
    expect(firstEnd(`"'${han.repeat(78)}${stop}'"${han.repeat(100)}`)).toBe(83);
    expect(firstEnd(`${han.repeat(80)}${stop}"${han.repeat(100)}"`)).toBe(81);
  });

  it('does not count an apostrophe between letters as a quote', () => {
    const han = String.fromCodePoint(0x6587);
    const stop = String.fromCodePoint(0x3002);
    const text = `'don't${han.repeat(70)}${stop}'${han.repeat(100)}`;
    expect(splitDocument(documentOf([blockWith('0', 'paragraph', [text])]), { env: {} })[0]!.end).toBe(78);
  });

  it('prefers a sentence end to a word start to a grapheme cut, over a document where each is possible', () => {
    const sentences = `${'a'.repeat(60)}. ${'b'.repeat(60)} ${'c'.repeat(60)}`;
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', [sentences])]), { env: {} });
    expect(units.map((u) => u.text)).toEqual([`${'a'.repeat(60)}. `, `${'b'.repeat(60)} ${'c'.repeat(60)}`]);
    const words = `${'a'.repeat(100)} ${'b'.repeat(40)} ${'c'.repeat(40)}`;
    expect(splitDocument(documentOf([blockWith('0', 'paragraph', [words])]), { env: {} }).map((u) => u.text)).toEqual([`${'a'.repeat(100)} ${'b'.repeat(40)} `, 'c'.repeat(40)]);
  });

  it('cuts a paragraph with punctuation over the limit only after a sentence end', () => {
    const text = Array.from({ length: 12 }, (_, i) => `${SENTENCE.replace('today', `day ${i}`)}`).join(' ');
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', [text])]));
    expect(units.length).toBeGreaterThan(1);
    for (const u of units.slice(0, -1)) expect(u.text.trimEnd().endsWith('.')).toBe(true);
    for (const u of units.slice(1)) expect(u.text[0]).toMatch(/[A-Z]/);
  });

  it('never cuts a block under the limit and keeps each block apart', () => {
    const doc = documentOf([
      blockWith('0', 'heading', ['Title.']),
      blockWith('1', 'paragraph', [SENTENCE, ' ', SENTENCE]),
      blockWith('2', 'list_item', ['x'.repeat(150)]),
    ]);
    const units = splitDocument(doc);
    expect(units.map((u) => [u.index, u.count])).toEqual([[0, 1], [0, 1], [0, 1]]);
  });

  it('cuts a caption block without punctuation between words and divides its interval in order', () => {
    const text = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
    const doc = documentOf([blockWith('0', 'caption_segment', [text], { timing: { startMs: 1000, endMs: 61000 } })]);
    const units = splitDocument(doc);
    expect(units.length).toBeGreaterThan(3);
    for (const u of units) expect(u.engineText.length).toBeLessThanOrEqual(150);
    const original = text.split(' ');
    const words = units.flatMap((u) => u.engineText.split(' '));
    expect(words).toEqual(original);
    expect(units[0]!.timing!.startMs).toBe(1000);
    expect(units[units.length - 1]!.timing!.endMs).toBe(61000);
    units.slice(1).forEach((u, i) => expect(u.timing!.startMs).toBe(units[i]!.timing!.endMs));
    const total = units.reduce((sum, u) => sum + (u.timing!.endMs - u.timing!.startMs), 0);
    expect(total).toBe(60000);
  });

  it('uses a word boundary for a sentence longer than the limit and then goes on with sentences', () => {
    const long = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ') + '.';
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', ['Short one. ', long, ' Last one.'])]));
    expect(units[0]!.text).toBe('Short one. ');
    expect(units[units.length - 1]!.text.endsWith('. Last one.')).toBe(true);
    for (const u of units) expect(u.engineText.length).toBeLessThanOrEqual(150);
  });

  it('cuts text in a script without spaces at a grapheme boundary and loses nothing', () => {
    const text = String.fromCodePoint(0x1f600).repeat(200) + 'e' + String.fromCodePoint(0x301);
    const doc = documentOf([blockWith('0', 'paragraph', [text])]);
    const units = splitDocument(doc);
    expect(units.map((u) => u.text).join('')).toBe(text);
    for (const u of units) {
      expect(u.text.codePointAt(0)).not.toBe(0x301);
      expect(u.text.charCodeAt(0)).not.toBeGreaterThanOrEqual(0xdc00);
    }
  });

  it('does not cut inside a number written with digits', () => {
    const text = 'a'.repeat(148) + '123456789 and more';
    const units = splitDocument(documentOf([blockWith('0', 'paragraph', [text])]));
    expect(units.map((u) => u.text).join('')).toBe(text);
    expect(units[0]!.text).not.toMatch(/\d$/);
  });

  it('leaves code blocks out and keeps surrounding whitespace out of the engine text', () => {
    const doc = documentOf([
      blockWith('0', 'code', ['const a = 1; '.repeat(40)]),
      blockWith('1', 'paragraph', ['  padded text \n']),
      blockWith('2', 'paragraph', ['   ']),
      blockWith('3', 'paragraph', ['']),
    ]);
    const units = splitDocument(doc);
    expect(units.map((u) => u.blockId)).toEqual(doc.blocks.slice(1).map((b) => b.id));
    expect(units[0]!.engineText).toBe('padded text');
    expect(units[0]!.assemble('Translated')).toBe('  Translated \n');
    expect(units[1]!.needsEngine).toBe(false);
    expect(units[2]!.needsEngine).toBe(false);
  });
});
