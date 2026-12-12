import { describe, expect, it } from '@jest/globals';
import { createDocument, DocumentModelError } from './index';

const block = (id: string, timing?: { startMs: number; endMs: number }) => ({
  id,
  kind: 'caption_segment',
  text: id,
  locator: id,
  ...(timing ? { timing } : {}),
});
const make = (...blocks: ReturnType<typeof block>[]) => () => createDocument({ meta: { format: 'srt' }, blocks });
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as DocumentModelError).code;
  }
  return 'no error';
};

describe('timing', () => {
  it('timing that runs backwards is refused', () => {
    expect(codeOf(make(block('a', { startMs: 500, endMs: 400 })))).toBe('invalid_timing');
    expect(codeOf(make(block('a', { startMs: -1, endMs: 5 })))).toBe('invalid_timing');
    expect(codeOf(make(block('a', { startMs: 1.5, endMs: 5 })))).toBe('invalid_timing');
    expect(codeOf(make(block('a', { startMs: 100, endMs: 200 }), block('b', { startMs: 99, endMs: 300 })))).toBe('timing_out_of_order');
  });

  it('accepts equal starts, zero length, untimed blocks between timed ones, and overlap', () => {
    const doc = make(
      block('a', { startMs: 0, endMs: 0 }),
      block('x'),
      block('b', { startMs: 0, endMs: 900 }),
      block('c', { startMs: 500, endMs: 600 }),
    )();
    expect(doc.blocks.map((b) => b.timing?.startMs)).toEqual([0, undefined, 0, 500]);
  });
});
