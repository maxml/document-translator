// Properties found by the hostile review of DT-036 (F1-F7). Each test pins the property at the parser or writer, not at one input.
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

const withText = (document: Document, part: string): Block => {
  const found = document.blocks.filter((b) => b.text.includes(part));
  expect(found).toHaveLength(1);
  return found[0]!;
};
const isCode = (block: Block): void => {
  expect(block.kind).toBe('code');
  expect(block.translatable).toBe(false);
};
const offered = (document: Document): string[] => translatableBlocks(document).map((b) => b.text);
const translateOne = (document: Document, block: Block, text: string): Document => attachTranslation(document, block.id, 'uk', text);
const kinds = (document: Document): string[] => document.blocks.map((b) => b.kind);

describe('F1: a block that opens after a list marker', () => {
  it('a fence on the marker line is untranslatable code and the paragraph after it is separate', () => {
    const source = '- ```js\n  print("hello")\n  ```\n\nAfter.\n';
    const document = read(source);
    isCode(withText(document, 'print'));
    expect(offered(document)).toEqual(['After.']);
    expect(write(document)).toBe(source);
    expect(write(translateAll(document), 'uk')).toBe('- ```js\n  print("hello")\n  ```\n\nAFTER.\n');
  });

  it('holds for ordered markers, tilde fences, nested markers and html after the marker', () => {
    for (const source of [
      '1. ~~~\n   raw code\n   ~~~\n\nAfter.\n',
      '- - ```\n    raw code\n    ```\n\nAfter.\n',
      '* <div>\n  raw code\n\nAfter.\n',
      '- > ```\n  > raw code\n  > ```\n\nAfter.\n',
    ]) {
      const document = read(source);
      isCode(withText(document, 'raw code'));
      expect(offered(document)).toEqual(['After.']);
      expect(write(document)).toBe(source);
    }
  });

  it('an unclosed fence on a marker line ends with its list item', () => {
    const document = read('- ```\n  raw code\n\nAfter.\n');
    isCode(withText(document, 'raw code'));
    expect(offered(document)).toEqual(['After.']);
  });
});

describe('F2: verbatim blocks end where their container ends', () => {
  it('an unclosed fence in a block quote stops at the end of the quote', () => {
    const source = '> ~~~\n> raw code\n\nOutside text.\n';
    const document = read(source);
    isCode(withText(document, 'raw code'));
    expect(withText(document, 'raw code').text).toBe('> ~~~\n> raw code\n');
    expect(offered(document)).toEqual(['Outside text.']);
    expect(write(document)).toBe(source);
  });

  it('an html block in a block quote stops at a line that is not in the quote', () => {
    const document = read('> <div>\n> x\nlazy line\n\nOutside text.\n');
    isCode(withText(document, '<div>'));
    expect(offered(document)).toEqual(['lazy line', 'Outside text.']);
    const comment = read('> <!-- a\n> b\n\nOutside text.\n');
    expect(offered(comment)).toEqual(['Outside text.']);
  });
});

describe('F3: indented code by columns', () => {
  it('a tab-indented block and a quoted indented block are code', () => {
    for (const source of ['\tprint("hello")\n', '>     print("hello")\n', '> text\n>\n>     print("hello")\n', 'Para.\n\n\tprint("hello")\n\tmore\n']) {
      const document = read(source);
      isCode(withText(document, 'print'));
      expect(write(translateAll(document), 'uk').toLowerCase()).toContain('print("hello")');
      expect(write(document)).toBe(source);
    }
  });

  it('a quoted code block ends when the indentation ends', () => {
    const document = read('>     code\n> Text after.\n');
    isCode(withText(document, 'code'));
    expect(offered(document)).toEqual(['Text after.']);
  });
});

describe('F4: long link destinations', () => {
  it('protects the whole destination across the old search window', () => {
    for (const length of [10, 399, 400, 401, 5000, 70000]) {
      const target = `](./${'a'.repeat(length)}.md)`;
      const text = `See [Guide${target} now.\n`;
      const document = read(text);
      const block = document.blocks[0]!;
      const covered = block.protectedSpans.map((s) => block.text.slice(s.start, s.end));
      expect(covered).toContain(target);
      expect(write(translateAll(document), 'uk')).toBe(`SEE [GUIDE${target} NOW.\n`);
    }
  });

  it('protects a long autolink, a long titled link and a long reference label', () => {
    const url = `https://example.com/${'b'.repeat(600)}`;
    const covered = (text: string) => protectedSpansOf(text).map((s) => text.slice(s.start, s.end));
    expect(covered(`x <${url}> y`)).toContain(`<${url}>`);
    const titled = `](./${'c'.repeat(500)}.md "A title with spaces")`;
    expect(covered(`[a${titled} b`)).toContain(titled);
    const label = `][${'d'.repeat(600)}]`;
    expect(covered(`[a${label} b`)).toContain(label);
  });

  it('stays linear on hostile text', () => {
    const started = Date.now();
    protectedSpansOf('](a(](b '.repeat(40000));
    protectedSpansOf(`${'](('.repeat(100000)}`);
    protectedSpansOf('<a '.repeat(200000));
    expect(Date.now() - started).toBeLessThan(10000);
  });
});

describe('F5: link reference definitions over several lines', () => {
  it('a destination on the next line is part of the definition', () => {
    const source = '[Guide][ref]\n\n[ref]:\n  /docs/guide\n';
    const document = read(source);
    expect(offered(document)).toEqual(['[Guide][ref]']);
    isCode(withText(document, '/docs/guide'));
    expect(write(translateAll(document), 'uk')).toBe('[GUIDE][ref]\n\n[ref]:\n  /docs/guide\n');
  });

  it('a title on the following lines is part of the definition', () => {
    for (const definition of ['[ref]: /docs/guide\n  "The Title"\n', '[ref]:\n  /docs/guide\n  "The Title"\n', "[ref]: /docs/guide 'The\n  Title'\n", '[ref]: <./a b.md>\n(The Title)\n']) {
      const document = read(`Text.\n\n${definition}\nAfter.\n`);
      expect(offered(document)).toEqual(['Text.', 'After.']);
      expect(write(document)).toBe(`Text.\n\n${definition}\nAfter.\n`);
    }
  });
});

describe('F6: the writer refuses a translation that changes protected content', () => {
  const source = 'Use `npm` and [Guide](./guide.md) at https://example.com/x or <https://example.com/y>[^1].\n';
  const document = read(source);
  const block = document.blocks[0]!;

  it('refuses changed code, changed targets, changed URLs and missing spans', () => {
    for (const bad of [
      'Utilisez `NPM` et [Guide](./guide.md) a https://example.com/x ou <https://example.com/y>[^1].',
      'Utilisez `npm` et [Guide](./GUIDE.md) a https://example.com/x ou <https://example.com/y>[^1].',
      'Utilisez `npm` et [Guide](./guide.md) a HTTPS://EXAMPLE.COM/X ou <https://example.com/y>[^1].',
      'Utilisez npm et [Guide](./guide.md) a https://example.com/x ou <https://example.com/y>[^1].',
      'Utilisez `npm` et Guide a https://example.com/x ou <https://example.com/y>[^1].',
      'Utilisez `npm` et [Guide](./guide.md) a https://example.com/x ou <https://example.com/y>.',
    ]) {
      const error = refusal(() => write(translateOne(document, block, bad), 'uk'));
      expect(error.code).toBe('protected_content_changed');
      expect(error.next_step).not.toBe('');
    }
  });

  it('writes a translation that keeps every protected span, in any order, and the source when asked for no language', () => {
    const good = 'Utilisez [Guide](./guide.md) et `npm` a https://example.com/x ou <https://example.com/y>[^1].';
    const translated = translateOne(document, block, good);
    expect(write(translated, 'uk')).toBe(`${good}\n`);
    expect(write(translated)).toBe(source);
  });

  it('refuses a changed target that is longer than the old search window', () => {
    const long = read(`[Guide](./${'a'.repeat(900)}.md)\n`);
    const bad = translateOne(long, long.blocks[0]!, `[Guide](./${'A'.repeat(900)}.md)`);
    expect(refusal(() => write(bad, 'uk')).code).toBe('protected_content_changed');
  });
});

describe('F7: translated prose cannot start a new block', () => {
  const structure = (text: string): string[] => kinds(read(text));

  it('a paragraph stays a paragraph for translations that start a block', () => {
    const document = read('Hello\n');
    const block = document.blocks[0]!;
    const cases: [string, string][] = [
      ['# Bonjour', '\\# Bonjour'],
      ['1. Bonjour', '1\\. Bonjour'],
      ['1) Bonjour', '1\\) Bonjour'],
      ['- Bonjour', '\\- Bonjour'],
      ['+ Bonjour', '\\+ Bonjour'],
      ['> Bonjour', '\\> Bonjour'],
      ['```js', '\\```js'],
      ['~~~', '\\~~~'],
      ['<div>', '\\<div>'],
      ['[ref]: /x', '\\[ref]: /x'],
      ['Bonjour\n# Salut', 'Bonjour\n\\# Salut'],
      ['Bonjour\n===', 'Bonjour\n\\==='],
      ['Bonjour\n---', 'Bonjour\n\\---'],
      ['Bonjour\n***', 'Bonjour\n\\***'],
      ['a | b\n--|--', 'a | b\n\\--|--'],
      ['Bonjour\n\n\nSalut', 'Bonjour\nSalut'],
    ];
    for (const [translation, expected] of cases) {
      const out = write(translateOne(document, block, translation), 'uk');
      expect(out).toBe(`${expected}\n`);
      expect(structure(out)).toEqual(['paragraph']);
    }
  });

  it('a list item, a quoted paragraph and a heading keep their block type', () => {
    const list = read('- Hello\n');
    expect(structure(write(translateOne(list, list.blocks[0]!, '# Bonjour'), 'uk'))).toEqual(['list_item']);
    expect(structure(write(translateOne(list, list.blocks[0]!, 'Bonjour\n- un\n- deux'), 'uk'))).toEqual(['list_item']);
    const quote = read('> Hello\n');
    expect(structure(write(translateOne(quote, quote.blocks[0]!, 'Bonjour\n# Salut\n```'), 'uk'))).toEqual(['paragraph']);
    const heading = read('# Hello\n');
    expect(write(translateOne(heading, heading.blocks[0]!, '1. Bonjour #'), 'uk')).toBe('# 1. Bonjour \\#\n');
    expect(structure(write(translateOne(heading, heading.blocks[0]!, '1. Bonjour #'), 'uk'))).toEqual(['heading']);
    const setext = read('Hello\n=====\n');
    expect(structure(write(translateOne(setext, setext.blocks[0]!, '- Bonjour'), 'uk'))).toEqual(['heading']);
  });

  it('leaves protected inline html at the start of a line alone and ordinary text untouched', () => {
    const document = read('<b>Hello</b> world\n');
    const block = document.blocks[0]!;
    expect(write(translateOne(document, block, '<b>Bonjour</b> monde'), 'uk')).toBe('<b>Bonjour</b> monde\n');
    const plain = read('Hello\n');
    expect(write(translateOne(plain, plain.blocks[0]!, 'Un - deux > trois # quatre 2024. fin'), 'uk')).toBe('Un - deux > trois # quatre 2024. fin\n');
    // a source span that is a block-level tag cannot be moved to the start of a line without starting an html block
    const tag = read('Look at <p> tag\n');
    expect(refusal(() => write(translateOne(tag, tag.blocks[0]!, '<p> tag voir'), 'uk')).code).toBe('protected_content_changed');
    expect(write(translateOne(tag, tag.blocks[0]!, 'Voir <p> tag'), 'uk')).toBe('Voir <p> tag\n');
  });

  it('an identity translation of the README structure is not escaped', () => {
    const document = read('Para one\ncontinues here\n\n1. one\n2. two\n');
    expect(write(translateAll(document, 'uk', (b) => b.text), 'uk')).toBe('Para one\ncontinues here\n\n1. one\n2. two\n');
  });
});
