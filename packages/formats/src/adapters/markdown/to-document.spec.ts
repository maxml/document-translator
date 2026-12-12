import { translatableBlocks } from '@document-translator/document-model';
import { read, readmeBytes } from './test-support';

const document = read(readmeBytes());
const offered = translatableBlocks(document);
const textOf = (...parts: string[]) => offered.map((b) => b.text).filter((t) => parts.some((p) => t.includes(p)));

describe('markdown to document', () => {
  it('code, URLs, front matter and HTML are never offered for translation', () => {
    const all = offered.map((b) => b.text).join('\n');
    // fenced code, tilde fence, indented code, front matter, HTML block and comment
    for (const secret of ['npm install', 'function hello', 'tilde fence', "require('acme-widgets')", 'demo: one', 'align="center"', 'spanning lines']) {
      expect(all).not.toContain(secret);
    }
    const kinds = new Map(document.blocks.map((b) => [b.text, b]));
    for (const secret of ['npm install', 'function hello', 'demo: one', 'align="center"']) {
      const block = document.blocks.find((b) => b.text.includes(secret))!;
      expect(block.kind).toBe('code');
      expect(block.translatable).toBe(false);
    }
    expect(kinds.size).toBeGreaterThan(10);
    // every URL inside offered text lies inside a protected span
    for (const block of offered) {
      for (const match of block.text.matchAll(/https?:\/\/[^\s)>"]+/g)) {
        const at = match.index!;
        expect(block.protectedSpans.some((s) => s.start <= at && at + 1 <= s.end)).toBe(true);
      }
    }
  });

  it('marks inline code, link targets, autolinks and footnote references as protected spans', () => {
    const block = offered.find((b) => b.text.startsWith('Acme Widgets builds'))!;
    const protectedText = block.protectedSpans.map((s) => block.text.slice(s.start, s.end));
    expect(protectedText).toEqual(expect.arrayContaining(['](https://docs.example.com/guide_(v2))', 'https://example.com/start', '`inline code with | pipe`']));
    const note = offered.find((b) => b.text.startsWith('Footnote reference'))!;
    const noteSpans = note.protectedSpans.map((s) => note.text.slice(s.start, s.end));
    expect(noteSpans).toEqual(['[^1]', '<https://example.com/auto>', '<me@example.com>']);
  });

  it('gives headings, list items, table cells and paragraphs their own blocks and keeps link text and alt text translatable', () => {
    const kinds = new Set(offered.map((b) => b.kind));
    expect(kinds).toEqual(new Set(['heading', 'paragraph', 'list_item', 'table_cell']));
    expect(textOf('Setext heading', 'Another level two', 'Installation')).toHaveLength(3);
    expect(textOf('documentation')).not.toHaveLength(0);
    expect(textOf('Screenshot of the dashboard')).toHaveLength(1);
    const cells = offered.filter((b) => b.kind === 'table_cell').map((b) => b.text);
    expect(cells).toEqual(expect.arrayContaining(['Option', 'The widget name, like `a\\|b`', 'alpha', 'second']));
    expect(document.meta.title).toBe('Acme Widgets [![Build](https://img.shields.io/badge/build-passing-green.svg)](https://ci.example.com/acme)');
  });
});
