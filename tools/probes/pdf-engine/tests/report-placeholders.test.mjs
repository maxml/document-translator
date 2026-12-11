import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, formatSummary, formatRows, isLanguageList, canonicalNumbers } from '../helpers/report-placeholders.mjs';

// Ukrainian text is written with escapes: this file is no sample path.
const UK = '\u0423\u043a\u0440\u0430\u0457\u043d\u0441\u044c\u043a\u0430';
const GARBAGE = `English, ${UK}, Français..`;

test('a language list is recognised and ordinary lists are not', () => {
  assert.equal(isLanguageList(GARBAGE), true);
  assert.equal(isLanguageList('Hello, world'), false);
  assert.equal(isLanguageList('Alice, Bob, Carol.'), false);
  assert.equal(isLanguageList(''), false);
});

test('canonicalNumbers treats localised separators as the same number', () => {
  assert.deepEqual(canonicalNumbers('3.5 days'), ['3.5']);
  assert.deepEqual(canonicalNumbers('3,5 \u0434\u043d\u0456\u0432'), ['3.5']);
  assert.deepEqual(canonicalNumbers('100,000 steps'), ['100000']);
  assert.deepEqual(canonicalNumbers('100 000 \u043a\u0440\u043e\u043a\u0456\u0432'), ['100000']);
  assert.deepEqual(canonicalNumbers('100 000'), ['100000']);
  assert.deepEqual(canonicalNumbers('a {v3} b 12%'), ['12%']);
});

test('placeholders that come back are counted as intact', () => {
  const a = analyze([{ src: 'a {v1} b {v2}', out: 'x {v1} y {v2}' }]);
  assert.equal(a.requests, 1);
  assert.equal(a.withPlaceholders, 1);
  assert.equal(a.occurrences, 2);
  assert.equal(a.intact, 1);
  assert.equal(a.broken, 0);
  assert.equal(a.occurrencesBack, 2);
  assert.deepEqual(a.shapes, { '{vN}': 2 });
});

test('a replaced answer is a broken request and a garbage answer', () => {
  const a = analyze([
    { src: 'Jane Roe{v1}Example Lab jane@example.org', out: GARBAGE },
    { src: 'Jane Roe{v1}Example Lab jane@example.org', out: GARBAGE },
    { src: 'plain', out: 'ok' },
  ]);
  assert.equal(a.withPlaceholders, 2);
  assert.equal(a.broken, 2);
  assert.equal(a.occurrencesBack, 0);
  assert.equal(a.garbage.length, 2);
  assert.equal(a.garbage[0].src, 'Jane Roe{v1}Example Lab jane@example.org');
});

test('number checks separate localisation from loss', () => {
  const a = analyze([
    { src: 'It took 3.5 days', out: '\u0426\u0435 3,5 \u0434\u043d\u0456\u0432' },
    { src: 'about 100,000 steps', out: '\u0431\u043b\u0438\u0437\u044c\u043a\u043e 100 000 \u043a\u0440\u043e\u043a\u0456\u0432' },
    { src: 'every 10 minutes and 5 checkpoints', out: '\u043a\u043e\u0436\u043d\u0456 5 \u0442\u043e\u0447\u043e\u043a' },
    { src: 'no numbers', out: 'none' },
  ]);
  assert.equal(a.numbers.requests, 3);
  assert.equal(a.numbers.strict, 3);
  assert.equal(a.numbers.normalised, 1);
});

test('the summary has the three labelled sections and is ASCII only', () => {
  const a = analyze([
    { src: 'Jane{v1}Google Research jane@example.org', out: GARBAGE },
    { src: 'x {v1}', out: `${UK} {v1}` },
  ]);
  const s = formatSummary(a);
  assert.match(s, /^\[placeholder-result\]$/m);
  assert.match(s, /^\[garbage-answer\]$/m);
  assert.match(s, /^\[number-mismatches\]$/m);
  assert.match(s, /^requests_with_placeholders=2$/m);
  assert.match(s, /^broken_requests=1$/m);
  assert.match(s, /^count=1$/m);
  assert.match(s, /list of language names/);
  assert.match(s, /Jane\{v1\}Google Research jane@example\.org/);
  assert.match(s, /\{vN\}:2/);
  assert.match(s, /^[\x00-\x7f]*$/);
});

test('per-string rows show placeholders sent and returned and numbers, in ASCII', () => {
  const a = analyze([{ src: 'a {v1} b 3.5', out: `${UK} {v1} 3,5` }]);
  const rows = formatRows(a);
  assert.match(rows, /sent=\{v1\}/);
  assert.match(rows, /returned=\{v1\}/);
  assert.match(rows, /numbers=3\.5 -> 3,5/);
  assert.match(rows, /^[\x00-\x7f]*$/);
});
