import { describe, expect, it } from '@jest/globals';
import { deriveBlockId } from './block-id';
import { readMarkdown } from './test-support';
import { toJSON } from './serialise';

const MD = '# Title\n\nSome `code` and [a link](http://x.test).\n\n- one\n- two\n\n```js\nlet a = 1;\n```\n';

describe('block ids', () => {
  it('block ids are stable for the same input', () => {
    const first = readMarkdown(MD).blocks.map((b) => b.id);
    const second = readMarkdown(MD).blocks.map((b) => b.id);
    expect(first.length).toBe(5);
    expect(second).toEqual(first);
    expect(toJSON(readMarkdown(MD))).toEqual(toJSON(readMarkdown(MD)));
  });

  it('an edited block gets a new id and the others keep theirs', () => {
    const before = readMarkdown(MD).blocks.map((b) => b.id);
    const after = readMarkdown(MD.replace('- two', '- twenty')).blocks.map((b) => b.id);
    expect(after.filter((id, i) => id !== before[i])).toHaveLength(1);
  });

  it('position and text cannot be shifted into each other', () => {
    expect(deriveBlockId('1', '2x')).not.toBe(deriveBlockId('12', 'x'));
    expect(deriveBlockId('0', 'a')).not.toBe(deriveBlockId('1', 'a'));
    expect(deriveBlockId('0', 'a')).toMatch(/^[0-9a-f]{32}$/);
  });
});
