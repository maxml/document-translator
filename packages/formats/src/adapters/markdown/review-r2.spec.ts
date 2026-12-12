// Reproductions of the second hostile review of DT-036 (F1, F2, F3, F5, F6, F7, N1, N2), each with the review's exact input.
import { translatableBlocks } from '@document-translator/document-model';
import { attachTranslation } from '@document-translator/document-model/unchecked';
import type { Block, Document } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import { protectedSpansOf } from './inline';
import { read, translateAll, write } from './test-support';

const refusal = (fn: () => unknown): FormatError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof FormatError) return error;
    throw error;
  }
  throw new Error('expected a FormatError');
};
const offered = (document: Document): string[] => translatableBlocks(document).map((b) => b.text);
const codeText = (document: Document): string[] => document.blocks.filter((b) => b.kind === 'code').map((b) => b.text);
const translateOne = (document: Document, block: Block, text: string): Document => attachTranslation(document, block.id, 'uk', text);
const kinds = (text: string): string[] => read(text).blocks.map((b) => b.kind);

describe('F1: a tab after the list marker puts the content at column four', () => {
  it('a two-space line after `-<tab>` fence is outside the item', () => {
    const source = '-\t```\n  Not code anymore.\n\nAfter.\n';
    const document = read(source);
    expect(codeText(document)).toEqual(['-\t```\n']);
    expect(offered(document)).toEqual(['Not code anymore.', 'After.']);
    expect(write(document)).toBe(source);
  });

  it('a fence inside a quote inside a list item ends where the quote ends, and the item goes on', () => {
    const source = '- > ~~~\n  > raw code\n\n  Outside.\n';
    const document = read(source);
    expect(codeText(document)).toEqual(['- > ~~~\n  > raw code\n']);
    expect(offered(document)).toEqual(['Outside.']);
    expect(write(document)).toBe(source);
  });
});

describe('F2: a fence or html block that opens on a list continuation line ends with the item', () => {
  it('stops before the text outside the list item', () => {
    const source = '- item\n\n  ~~~\n  code\n\nOutside.\n';
    const document = read(source);
    expect(codeText(document)).toEqual(['  ~~~\n  code\n']);
    expect(offered(document)).toEqual(['item', 'Outside.']);
    expect(write(document)).toBe(source);
    const html = read('- item\n\n  <div>\n  x\n\nOutside.\n');
    expect(offered(html)).toEqual(['item', 'Outside.']);
  });
});

describe('F3: indentation is decided before a quote marker is taken off', () => {
  it('an indented `>` is code, also after a list that has ended', () => {
    for (const source of ['    > print("hello")\n', '- item\n\n>     print("hello")\n']) {
      const document = read(source);
      expect(codeText(document).join('')).toContain('print("hello")');
      expect(offered(document).join('')).not.toContain('print');
      expect(write(translateAll(document), 'uk').toLowerCase()).toContain('print("hello")');
      expect(write(translateAll(document), 'uk')).not.toContain('PRINT');
    }
  });
});

describe('F5: a definition title of any length and with escaped delimiters', () => {
  it('is kept whole', () => {
    const long = `[ref]: /docs/guide\n  "${Array(13).fill('title').join('\n  ')}"\n`;
    const escaped = '[ref]: /docs/guide\n  "a\\"b"\n';
    const many = `[ref]: /docs/guide\n  "${Array(3000).fill('title').join('\n  ')}"\n`;
    for (const source of [long, escaped, many]) {
      const document = read(`Text.\n\n${source}\nAfter.\n`);
      expect(offered(document)).toEqual(['Text.', 'After.']);
      expect(write(translateAll(document), 'uk')).toBe(`TEXT.\n\n${source}\nAFTER.\n`);
    }
  });
});

describe('F6: protected spans come back exactly, with the same count', () => {
  it('refuses a URL that is extended and a code span that is dropped once', () => {
    const url = read('Visit https://example.com/a\n');
    expect(refusal(() => write(translateOne(url, url.blocks[0]!, 'Voir https://example.com/abc'), 'uk')).code).toBe('protected_content_changed');
    const twice = read('Run `npm` and `npm`\n');
    expect(refusal(() => write(translateOne(twice, twice.blocks[0]!, 'Run `npm`'), 'uk')).code).toBe('protected_content_changed');
    expect(write(translateOne(twice, twice.blocks[0]!, 'Lancer `npm` et `npm`'), 'uk')).toBe('Lancer `npm` et `npm`\n');
  });

  it('refuses a span that sits inside different markup in the translation', () => {
    const source = read('See `npm`\n');
    expect(refusal(() => write(translateOne(source, source.blocks[0]!, 'Voir ``npm``'), 'uk')).code).toBe('protected_content_changed');
  });
});

describe('F7: every line ending ends a line', () => {
  it('a carriage return that introduces `#` is escaped, for all three endings', () => {
    const document = read('Hello\n');
    for (const eol of ['\r', '\r\n', '\n']) {
      const out = write(translateOne(document, document.blocks[0]!, `Bonjour${eol}# Salut`), 'uk');
      expect(out).toBe(`Bonjour${eol}\\# Salut\n`);
      expect(kinds(out)).toEqual(['paragraph']);
    }
  });
});

describe('N1: the scans are linear', () => {
  const time = (fn: () => unknown): number => {
    const started = process.hrtime.bigint();
    fn();
    return Number(process.hrtime.bigint() - started) / 1e6;
  };

  it('the review input with 200000 openers finishes under two seconds', () => {
    const bytes = Buffer.from('](a ('.repeat(200000) + ')');
    expect(time(() => read(bytes))).toBeLessThan(2000);
    expect(time(() => protectedSpansOf(bytes.toString('utf8')))).toBeLessThan(2000);
  });

  it.each([
    ['title opener without a closer', (k: number) => '](a ('.repeat(k) + ')'],
    ['quote title without a closer', (k: number) => '](a "'.repeat(k)],
    ['present closer, no link end', (k: number) => '](a ("t" x'.repeat(k) + ')'],
    ['shortcut references', (k: number) => '[a] '.repeat(k)],
    ['tight shortcut references', (k: number) => '[a]'.repeat(k)],
    ['nested list markers', (k: number) => '- '.repeat(k) + 'x\n'],
    ['definitions', (k: number) => '[a]: /x "t\n'.repeat(k)],
  ])('time grows at most linearly: %s', (_name, make) => {
    const k = 5000;
    // best of three, so one slow scheduler tick cannot decide the ratio
    const best = (size: number): number => Math.min(...[0, 1, 2].map(() => time(() => read(make(size)))));
    const small = best(k);
    const large = best(4 * k);
    expect(large).toBeLessThanOrEqual(8 * small + 50);
  });
});

describe('N2: identity translation keeps nested structure', () => {
  it('a list in a list and a heading in a list are written back byte for byte', () => {
    for (const source of ['- - Hello\n', '- # Hello\n', '1. - one\n   - two\n', '> - # Hello\n']) {
      const document = read(source);
      expect(write(translateAll(document, 'uk', (b) => b.text), 'uk')).toBe(source);
    }
  });

  it('prose that newly starts a block is still escaped', () => {
    const document = read('- Hello\n');
    expect(write(translateOne(document, document.blocks[0]!, '- Bonjour'), 'uk')).toBe('- \\- Bonjour\n');
  });
});
