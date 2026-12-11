import test from 'node:test';
import assert from 'node:assert/strict';
import { similarity, normalise, comparePages, formatComparison } from '../helpers/compare-pdfs.mjs';

test('normalise collapses whitespace', () => {
  assert.equal(normalise('  a \n b\t c '), 'a b c');
});

test('similarity is 1 for equal text and 0 for disjoint text', () => {
  assert.equal(similarity('abc', 'abc'), 1);
  assert.equal(similarity('', ''), 1);
  assert.equal(similarity('abc', 'xyz'), 0);
  const r = similarity('kitten', 'sitting');
  assert.ok(r > 0.5 && r < 0.8, String(r));
});

test('comparePages reports per page identity and the page count match', () => {
  const c = comparePages(['one\ntwo', 'same', 'x y'], ['one two', 'same', 'x z']);
  assert.equal(c.pagesA, 3);
  assert.equal(c.pagesB, 3);
  assert.equal(c.pageCountMatch, true);
  assert.deepEqual(c.pages.map((p) => p.identical), [false, true, false]);
  assert.deepEqual(c.pages.map((p) => p.normalisedEqual), [true, true, false]);
  assert.ok(c.pages[2].ratio < 1);
});

test('a missing page is a page count mismatch', () => {
  const c = comparePages(['a', 'b', 'c'], ['a', 'b']);
  assert.equal(c.pageCountMatch, false);
  assert.equal(c.pages.length, 3);
  assert.equal(c.pages[2].identical, false);
});

test('formatComparison prints counts and one row per page, in ASCII', () => {
  const c = comparePages(['a', 'b\u0434', 'c'], ['a', 'b', 'c']);
  const s = formatComparison('whole', 'merged', c);
  assert.match(s, /^pages: whole=3 merged=3 match=yes$/m);
  assert.match(s, /^page 1: identical$/m);
  assert.match(s, /^page 2: differs ratio=/m);
  assert.match(s, /^identical_pages=2 differing_pages=1$/m);
  assert.match(s, /^[\x00-\x7f]*$/);
});

test('a page count mismatch is printed as match=NO', () => {
  const s = formatComparison('whole', 'merged', comparePages(['a', 'b', 'c'], ['a', 'b']));
  assert.match(s, /^pages: whole=3 merged=2 match=NO$/m);
});
