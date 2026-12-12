import { FormatError } from '../../errors';
import { MARKDOWN_LIMITS, parseMarkdown } from './parse';
import { adapter } from './index';
import { read, write } from './test-support';

const refusal = (fn: () => unknown): FormatError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof FormatError) return error;
    throw error;
  }
  throw new Error('expected a FormatError');
};

describe('hostile markdown', () => {
  it('NUL bytes and invalid UTF-8 are refused with their own codes', () => {
    expect(refusal(() => read(Buffer.from('# ok\0 hidden\n'))).code).toBe('binary_in_text');
    expect(refusal(() => read(Buffer.from([0x23, 0x20, 0xff, 0xfe, 0x0a]))).code).toBe('invalid_utf8');
    expect(refusal(() => read(Buffer.from([0xc3, 0x28]))).code).toBe('invalid_utf8');
    // a NUL wins over bad UTF-8, and a good file is untouched
    expect(refusal(() => read(Buffer.from([0x00, 0xff]))).code).toBe('binary_in_text');
    expect(read(Buffer.from(`# fine ${String.fromCodePoint(0x436)}\n`)).blocks).toHaveLength(1);
    expect(refusal(() => read(Buffer.from([0xff]))).next_step).toMatch(/UTF-8/);
  });

  it('deep nesting and large files end within the cap', () => {
    const started = Date.now();
    const quotes = Buffer.from(`${'>'.repeat(5000)} deep\n`);
    expect(refusal(() => read(quotes)).code).toBe('nesting_too_deep');

    const nestedOk = Buffer.from(`${'> '.repeat(50)}fine\n`);
    expect(Buffer.from(adapter.fromDocument(read(nestedOk))).equals(nestedOk)).toBe(true);

    const links = Buffer.from('[a](http://x.test/1) '.repeat(200000));
    const linkDoc = read(links);
    expect(linkDoc.blocks).toHaveLength(1);
    expect(linkDoc.blocks[0]!.protectedSpans.length).toBeGreaterThanOrEqual(200000);
    expect(Buffer.from(adapter.fromDocument(linkDoc)).equals(links)).toBe(true);

    const unmatched = Buffer.from('`a ``b ```c ````d '.repeat(100000));
    expect(read(unmatched).blocks).toHaveLength(1);
    const brackets = Buffer.from('](x '.repeat(300000));
    expect(read(brackets).blocks).toHaveLength(1);

    const big = Buffer.alloc(20 * 1024 * 1024, 'word ');
    expect(refusal(() => read(big)).code).toBe('input_too_large');
    expect(Date.now() - started).toBeLessThan(MARKDOWN_LIMITS.maxMillis);
  });

  it('a file at the size limit is read, and a parse over its time limit is refused', () => {
    const atLimit = Buffer.alloc(MARKDOWN_LIMITS.maxBytes, 'word ');
    expect(read(atLimit).blocks).toHaveLength(1);
    const lines = Buffer.from('line\n\n'.repeat(5000));
    expect(refusal(() => parseMarkdown({ bytes: lines, name: 'a.md' }, { ...MARKDOWN_LIMITS, maxMillis: -1 })).code).toBe('parse_timeout');
  });

  it('script tags, javascript: links and escape sequences are parsed, never rendered or run', () => {
    const text = '<script>alert(1)</script>\n\n[x](javascript:alert(1)) \u001b[31m red\n\n<img src=x onerror=alert(1)>\n';
    const document = read(text);
    expect(document.blocks.find((b) => b.text.includes('<script>'))!.translatable).toBe(false);
    const link = document.blocks.find((b) => b.text.includes('javascript:'))!;
    expect(link.protectedSpans.map((s) => link.text.slice(s.start, s.end))).toContain('](javascript:alert(1))');
    expect(write(document)).toBe(text);
  });
});
