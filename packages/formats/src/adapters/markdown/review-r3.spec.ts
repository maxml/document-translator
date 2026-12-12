// Reproductions of the third hostile review of DT-036 (F1 reverse, F5 container, N3), each with the review's exact input.
import { translatableBlocks } from '@document-translator/document-model';
import { attachTranslation } from '@document-translator/document-model/unchecked';
import type { Block, Document } from '@document-translator/document-model';
import { FormatError } from '../../errors';
import { read, translateAll, write } from './test-support';

const offered = (document: Document): string[] => translatableBlocks(document).map((b) => b.text);
const codeText = (document: Document): string[] => document.blocks.filter((b) => b.kind === 'code').map((b) => b.text);
const translateOne = (document: Document, block: Block, text: string): Document => attachTranslation(document, block.id, 'uk', text);
const refused = (fn: () => unknown): boolean => {
  try {
    fn();
  } catch (error) {
    if (error instanceof FormatError) return true;
    throw error;
  }
  return false;
};

describe('F1 reverse: a closing fence has at most three spaces of indentation', () => {
  it('four-space backticks inside a fence do not close it', () => {
    const source = '```\n    ```\nprint("hello")\n```\n';
    const document = read(source);
    expect(codeText(document)).toEqual([source]);
    expect(offered(document)).toEqual([]);
    expect(write(translateAll(document), 'uk')).toBe(source);
  });

  it('the same inside a list item (indentation relative to the container), and a closer of three spaces still closes', () => {
    const inItem = read('- ```\n      ```\n  print("hello")\n  ```\n');
    expect(codeText(inItem)).toEqual(['- ```\n      ```\n  print("hello")\n  ```\n']);
    expect(offered(inItem)).toEqual([]);
    const closed = read('```\n   ```\nText.\n');
    expect(codeText(closed)).toEqual(['```\n   ```\n']);
    expect(offered(closed)).toEqual(['Text.']);
  });
});

describe('F5 container: a reference definition after a list or quote marker is not prose', () => {
  it('a definition with its title on the next line inside a list item stays unchanged', () => {
    const source = '- [ref]: /docs/guide\n  "title"\n';
    const document = read(source);
    expect(codeText(document)).toEqual([source]);
    expect(offered(document)).toEqual([]);
    expect(write(translateAll(document), 'uk')).toBe(source);
  });

  it('definitions on a continuation line and inside quotes', () => {
    const items = read('- item\n\n  [ref]: /docs/guide "title"\n');
    expect(codeText(items)).toEqual(['  [ref]: /docs/guide "title"\n']);
    expect(offered(items)).toEqual(['item']);
    const quoted = read('> - [ref]: /docs/guide\n>   "title"\n');
    expect(codeText(quoted)).toEqual(['> - [ref]: /docs/guide\n>   "title"\n']);
    expect(offered(quoted)).toEqual([]);
    const plain = read('- [ref] is a word, not a definition\n');
    expect(offered(plain)).toEqual(['[ref] is a word, not a definition']);
  });
});

describe('N4: a definition has nothing else on its line', () => {
  it('prose that starts like a definition is offered for translation', () => {
    expect(offered(read('- [Status]: delivery pending\n'))).toEqual(['[Status]: delivery pending']);
    expect(offered(read('[Status]: delivery pending\n'))).toEqual(['[Status]: delivery pending']);
    expect(offered(read('[ref]: word junk\n'))).toEqual(['[ref]: word junk']);
    expect(offered(read('[ref]: /x "title" junk\n'))).toEqual(['[ref]: /x "title" junk']);
    expect(offered(read('[ref]: /x "unclosed title\n'))).toEqual(['[ref]: /x "unclosed title']);
  });

  it('valid definitions stay untranslatable', () => {
    for (const source of ['[ref]: /x\n', '[ref]: /x "title"  \n', '[ref]: </x y> (title)\n', '[ref]:\n  /x\n  "t"\n', '- [ref]: /x\n', '[ref]: /x\nNext paragraph.\n']) {
      expect(offered(read(source)).join('|')).not.toContain('ref');
    }
    expect(offered(read('[ref]: /x\nNext paragraph.\n'))).toEqual(['Next paragraph.']);
  });
});

describe('N3:the source-opener exemption compares the complete marker', () => {
  it('a heading level inside a list item cannot change or disappear', () => {
    const document = read('- # Hello\n');
    const block = document.blocks[0]!;
    expect(refused(() => write(translateOne(document, block, '## Bonjour'), 'uk'))).toBe(true);
    expect(refused(() => write(translateOne(document, block, 'Bonjour'), 'uk'))).toBe(true);
    expect(write(translateOne(document, block, '# Bonjour'), 'uk')).toBe('- # Bonjour\n');
  });

  it('a bullet character and an ordered number cannot be swapped for another marker', () => {
    const bullets = read('- - Hello\n');
    expect(refused(() => write(translateOne(bullets, bullets.blocks[0]!, '* Bonjour'), 'uk'))).toBe(true);
    const ordered = read('- 1. Hello\n');
    expect(refused(() => write(translateOne(ordered, ordered.blocks[0]!, '2. Bonjour'), 'uk'))).toBe(true);
    expect(refused(() => write(translateOne(ordered, ordered.blocks[0]!, '1) Bonjour'), 'uk'))).toBe(true);
  });

  it('identity keeps the nested syntax byte for byte', () => {
    for (const source of ['- - Hello\n', '- # Hello\n', '- 1. Hello\n']) {
      const document = read(source);
      expect(write(translateAll(document, 'uk', (b) => b.text), 'uk')).toBe(source);
    }
  });
});
