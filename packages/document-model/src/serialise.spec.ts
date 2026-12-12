import { describe, expect, it } from '@jest/globals';
import { fromJSON, toJSON, fromRows, toRows, BLOCK_KINDS, createDocument } from './index';
import { attachTranslation } from './unchecked';
import { generateDocument, readMarkdown, writeMarkdown } from './test-support';

describe('serialisation', () => {
  it('fromJSON of toJSON is deep-equal for generated documents', () => {
    const seenKinds = new Set<string>();
    let withTiming = 0;
    let withTranslations = 0;
    for (let seed = 0; seed < 300; seed++) {
      for (const opts of [{}, { timed: true }, { translated: true }, { timed: true, translated: true }]) {
        const doc = generateDocument(seed, opts);
        const again = fromJSON(JSON.parse(JSON.stringify(toJSON(doc))));
        expect(again).toEqual(doc);
        expect(toJSON(again)).toEqual(toJSON(doc));
        for (const b of doc.blocks) {
          seenKinds.add(b.kind);
          if (b.timing) withTiming++;
          if (Object.keys(b.translations).length) withTranslations++;
        }
      }
    }
    expect([...seenKinds].sort()).toEqual([...BLOCK_KINDS].sort());
    expect(withTiming).toBeGreaterThan(100);
    expect(withTranslations).toBeGreaterThan(100);
  });

  it('rows round-trip the same way', () => {
    for (let seed = 0; seed < 200; seed++) {
      const doc = generateDocument(seed, { timed: true, translated: true });
      const { document, blocks } = toRows(doc);
      expect(fromRows(JSON.parse(JSON.stringify(document)), JSON.parse(JSON.stringify(blocks)).reverse())).toEqual(doc);
    }
  });

  it('fromJSON applies every construction rule and refuses a foreign version', () => {
    const doc = toJSON(createDocument({ meta: { format: 't' }, blocks: [{ id: 'a', kind: 'paragraph', text: 'x', locator: 1 }] }));
    expect(() => fromJSON({ ...doc, version: 2 })).toThrow(/version/);
    expect(() => fromJSON({ ...doc, blocks: [...doc.blocks, ...doc.blocks] })).toThrow(/same id/);
    expect(() => fromJSON({ ...doc, blocks: [{ ...doc.blocks[0], kind: 'x' }] })).toThrow(/kind/);
    expect(() => fromJSON(null)).toThrow();
  });

  it('a Markdown document with headings, paragraphs, lists, code, links and inline code round-trips without loss', () => {
    const md = [
      '# Guide',
      '',
      'Install it with `npm i x` and read [the docs](https://example.test/a_b).',
      'A second line of the same paragraph.',
      '',
      '## Steps',
      '',
      '- first `a`',
      '- second [link](http://l.test)',
      '1. numbered',
      '',
      '```sh',
      '# not a heading',
      'npm i x',
      '```',
      '',
      'Done.',
      '',
    ].join('\n');
    const doc = readMarkdown(md);
    expect(doc.blocks.map((b) => b.kind)).toEqual([
      'heading', 'paragraph', 'heading', 'list_item', 'list_item', 'list_item', 'code', 'paragraph',
    ]);
    // untranslated write-back is byte-identical, also after storing and loading
    expect(writeMarkdown(md, doc)).toBe(md);
    const stored = fromJSON(JSON.parse(JSON.stringify(toJSON(doc))));
    expect(writeMarkdown(md, stored)).toBe(md);
    // protected spans cover inline code and link targets and nothing else
    const para = doc.blocks[1]!;
    expect(para.protectedSpans.map((s) => para.text.slice(s.start, s.end))).toEqual(['`npm i x`', '](https://example.test/a_b)']);
    // translate everything translatable; the code block and all structure stay as they were
    let translated = stored;
    for (const b of stored.blocks) if (b.translatable) translated = attachTranslation(translated, b.id, 'uk', `UK(${b.text})`);
    const out = writeMarkdown(md, translated, 'uk');
    expect(out).toContain('# UK(Guide)');
    expect(out).toContain('- UK(first `a`)');
    expect(out).toContain('```sh\n# not a heading\nnpm i x\n```');
    expect(out.split('\n').length).toBe(md.split('\n').length);
    expect(writeMarkdown(md, translated, 'de')).toBe(md);
  });
});
