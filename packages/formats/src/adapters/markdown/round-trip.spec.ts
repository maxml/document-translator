import { translatableBlocks } from '@document-translator/document-model';
import { adapter } from './index';
import { fakeTranslate, fixture, read, readmeBytes, translateAll, write } from './test-support';

const source = readmeBytes().toString('utf8');

/** The structure of a Markdown text with every letter and digit removed: markers, hashes, pipes, fences, indentation. */
const skeleton = (text: string): string => text.replace(/[\p{L}\p{N}]/gu, '');

describe('markdown round trip', () => {
  it('reads and writes the README back byte for byte', () => {
    const out = adapter.fromDocument(read(readmeBytes()));
    expect(Buffer.from(out).equals(readmeBytes())).toBe(true);
  });

  it('the structure the user gave comes back', () => {
    const translated = write(translateAll(read(readmeBytes())), 'uk');
    expect(translated).not.toBe(source);
    // translatable text changed
    expect(translated).toContain('SMALL');
    expect(translated).toContain('NESTED ITEM ONE');
    expect(translated).toContain('SETEXT HEADING');
    expect(translated).toContain('| OPTION    | TYPE   | DEFAULT | DESCRIPTION                    |');
    // code, URLs, front matter, HTML stay untouched
    for (const keep of [
      '---\ntitle: Acme Widgets\ntags: [widgets, "demo: one"]\n---\n',
      '   ```bash\n   npm install acme-widgets --save\n   ```\n',
      '       const acme = require(\'acme-widgets\');',
      '// This comment must not be translated.',
      'return "https://example.com/not-translated";',
      '~~~\ntilde fence\n~~~',
      '<img src="https://example.com/logo.png" alt="Acme logo" width="120">',
      '<!-- a comment\nspanning lines -->',
      '](https://docs.example.com/guide_(v2))',
      'https://example.com/start',
      '`inline code with | pipe`',
      '![SCREENSHOT OF THE DASHBOARD](./images/dashboard.png "Dashboard title")',
      '[ref]: https://example.com/ref "Reference title"',
      '<https://example.com/auto>',
      '[^1]: THE FOOTNOTE TEXT IS TRANSLATABLE.',
    ]) {
      expect(translated).toContain(keep);
    }
    // heading levels, list markers and numbering, table shape, quote depth: same characters once letters and digits are gone
    expect(skeleton(translated)).toBe(skeleton(source));
    const lines = (text: string) => text.split('\n');
    expect(lines(translated)).toHaveLength(lines(source).length);
    const shape = (text: string) => lines(text).filter((l) => /^\s*\|/.test(l) || /\|/.test(l)).map((l) => l.replace(/[^|:\-]/g, ''));
    expect(shape(translated)).toEqual(shape(source));
    const markers = (text: string) => lines(text).map((l) => /^(\s*(?:>\s*)*(?:#{1,6}\s|[-*+]\s|\d+\.\s))/.exec(l)?.[1] ?? '');
    expect(markers(translated)).toEqual(markers(source));
  });

  it('writes a translation only for the language asked for, and the source text without one', () => {
    const translated = translateAll(read(readmeBytes()), 'uk');
    expect(write(translated)).toBe(source);
    expect(write(translated, 'de')).toBe(source);
    expect(write(translated, 'uk')).not.toBe(source);
  });

  it('keeps a table shape when a translation holds a pipe or a line break', () => {
    const document = read('| a | b |\n|---|---|\n| one | two |\n');
    const out = write(translateAll(document, 'uk', (b) => (b.text === 'one' ? 'x|y\nz' : b.text)), 'uk');
    expect(out).toBe('| a | b |\n|---|---|\n| x\\|y z | two |\n');
  });

  it('keeps a heading on one line and quote markers on extra lines', () => {
    const document = read('## Title\n\n> one\n> two\n');
    const out = write(translateAll(document, 'uk', (b) => (b.kind === 'heading' ? 'A\nB' : 'one\ntwo\nthree')), 'uk');
    expect(out).toBe('## A B\n\n> one\n> two\n> three\n');
  });

  it('round-trips Windows line endings, a byte order mark and a file without a final newline', () => {
    for (const bytes of [
      Buffer.from(fixture('front-matter.md').toString('utf8').replace(/\n/g, '\r\n')),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fixture('front-matter.md')]),
      Buffer.from('no newline at the end'),
      Buffer.from(''),
      Buffer.from('\n\n  \n'),
    ]) {
      expect(Buffer.from(adapter.fromDocument(read(bytes))).equals(bytes)).toBe(true);
    }
    const crlf = Buffer.from('# Hi\r\n\r\nline one\r\nline two\r\n');
    const out = write(translateAll(read(crlf), 'uk', fakeTranslate), 'uk');
    expect(out).toBe('# HI\r\n\r\nLINE ONE\r\nLINE TWO\r\n');
  });

  it('is a function of the file: reading twice gives the same block ids', () => {
    expect(read(readmeBytes()).blocks.map((b) => b.id)).toEqual(read(readmeBytes()).blocks.map((b) => b.id));
    expect(translatableBlocks(read(readmeBytes())).length).toBeGreaterThan(30);
  });
});
