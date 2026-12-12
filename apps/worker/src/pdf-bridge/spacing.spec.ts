import { respace } from './spacing';

describe('the space beside a placeholder', () => {
  it('comes back after the placeholder when the source had it', () => {
    expect(respace('more than {v1} seconds', 'more than {v1}seconds')).toBe('more than {v1} seconds');
  });

  it('comes back before the placeholder when the source had it', () => {
    expect(respace('The value {v1} is', 'The value{v1} is')).toBe('The value {v1} is');
  });

  it('is inserted on both sides when both were lost', () => {
    expect(respace('a {v0} b', 'a{v0}b')).toBe('a {v0} b');
  });

  it('adds nothing where the source had no space', () => {
    expect(respace('x{v1}y', 'x{v1}y')).toBe('x{v1}y');
    expect(respace('({v1}) done', '({v1})done')).toBe('({v1})done');
  });

  it('leaves punctuation and line ends alone', () => {
    expect(respace('See {v1} .', 'See {v1}.')).toBe('See {v1}.');
    expect(respace('{v1} is here', '{v1} here')).toBe('{v1} here');
    expect(respace('is {v1}', 'is {v1}')).toBe('is {v1}');
  });

  it('pairs the same placeholder by its order and works with a reordered answer', () => {
    // Each placeholder gets the spaces its own source spot had: {v1} was first in the source, so it has none before it.
    expect(respace('{v1} and {v2} end', '{v2}and{v1}end')).toBe('{v2} and{v1} end');
    expect(respace('{v1} a {v1} b', '{v1}a{v1}b')).toBe('{v1} a {v1} b');
  });

  it('returns the answer as it is when the placeholders do not match', () => {
    expect(respace('a {v1} b', 'a{v2}b')).toBe('a{v2}b');
    expect(respace('a {v1} b', 'a b')).toBe('a b');
    expect(respace('a {v1} b {v1}', 'a{v1}b')).toBe('a{v1}b');
  });

  it('is idempotent', () => {
    const once = respace('more than {v1} seconds', 'more than{v1}seconds');
    expect(respace('more than {v1} seconds', once)).toBe(once);
  });

  it('works with Cyrillic letters', () => {
    expect(respace('over {v1} seconds', 'bilьше {v1}секунди')).toBe('bilьше {v1} секунди');
  });
});
