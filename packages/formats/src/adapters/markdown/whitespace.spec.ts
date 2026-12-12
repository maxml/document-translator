import { adapter } from './index';
import { read, translateAll, write } from './test-support';

const roundTrip = (text: string): string => Buffer.from(adapter.fromDocument(read(text))).toString('utf8');

describe('markdown whitespace', () => {
  it('block boundary whitespace survives the round trip', () => {
    for (const text of [
      'Hard break with two spaces  \nnext line\n',
      'Trailing spaces at the end   \n\n',
      '   indented paragraph\n   second line indented\n',
      '- item\n    deeper continuation\n\t tab continuation\n',
      'Use `code` and  `more code`  around\n',
      '##   Spaced heading   ##   \n',
      '|  a  |b|\n|--|--|\n|   x|y   |\n',
      '> quoted  \n>   continued\n',
      'one\n\n\n\ntwo\n',
    ]) {
      expect(roundTrip(text)).toBe(text);
    }
  });

  it('keeps the whitespace outside the block text', () => {
    const document = read('   padded text   \n');
    expect(document.blocks[0]!.text).toBe('padded text');
    const doc = read('Line one  \n    line two  \n');
    expect(doc.blocks[0]!.text).toBe('Line one  \nline two');
  });

  it('puts a translation between the same margins', () => {
    const document = read('   padded text   \n');
    const translated = translateAll(document, 'uk', () => 'gepolsterter Text');
    expect(write(translated, 'uk')).toBe('   gepolsterter Text   \n');
  });
});
