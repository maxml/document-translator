// Fix round 1: the slice reader reads the declared default only, and an ambiguous slice fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readSliceValue } from "../compare-defaults.mjs";

test("two entries matching the key are ambiguous and throw", () => {
  const text = "export const u = {\n  UNIT_MAX_CHARS: { default: 300 },\n  UNIT_MAX_PARTS: { default: 5 },\n};\n";
  assert.throws(() => readSliceValue(text, /MAX/), /ambiguous/);
});

test("two defaults in one entry are ambiguous and throw", () => {
  assert.throws(() => readSliceValue("x = { UNIT_MAX: { default: 1, default: 2 } };", /MAX/), /ambiguous/);
});

test("a default that is not a number literal throws", () => {
  assert.throws(() => readSliceValue("x = { UNIT_MAX: { default: LIMIT } };", /MAX/), /not a number literal/);
  assert.throws(() => readSliceValue("x = { UNIT_MAX: { default: 1e3 } };", /MAX/), /not a number literal/);
});

test("a commented-out entry and a comment marker inside a string are handled", () => {
  const text = 'x = {\n  // UNIT_MAX_OLD: { default: 999 },\n  /* UNIT_MAX_X: { default: 998 } */\n  UNIT_MAX: { comment: "see http://a/b // not a comment", default: 150 },\n};\n';
  assert.equal(readSliceValue(text, /MAX/), 150);
});

test("a multi-line entry and a nested object are read at the top level of the entry", () => {
  const text = "x = {\n  UNIT_MAX: {\n    meta: { default: 7 },\n    default: 150,\n  },\n};\n";
  assert.equal(readSliceValue(text, /MAX/), 150);
});

test("a global regexp gives the same answer on every call", () => {
  const text = "x = { LENGTH_RATIO_FLOOR: { default: 0.6 } };";
  const re = /FLOOR/gi;
  assert.equal(readSliceValue(text, re), 0.6);
  assert.equal(readSliceValue(text, re), 0.6);
});
