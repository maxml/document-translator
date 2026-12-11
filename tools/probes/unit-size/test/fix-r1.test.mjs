// Fix round 1: the slice reader reads the declared default only, and an ambiguous slice fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecordValues, readSliceValue } from "../compare-defaults.mjs";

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

// Property: no row the probe fails passes every check the record names (digits check, floor, ceiling),
// and no passing row is refused by the floor or the ceiling, on every committed report.
test("every failing row of every committed report is refused by the digits check or the record's ratio fractions, and no passing row is", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "output");
  const record = readRecordValues(readFileSync(join(dir, "..", "..", "..", "..", "docs", "adr", "0019-unit-size-and-seams.md"), "utf8"));
  let failing = 0;
  let ratioOnly = 0;
  for (const name of ["report.txt", "report-seed-1.txt", "report-seed-2.txt", "report-seed-3.txt"]) {
    const reference = {};
    for (const line of readFileSync(join(dir, name), "utf8").split("\n")) {
      const c = line.trim().split(/\s+/);
      if (c.length < 8 || !/^[a-z]{2}-[a-z]{2}$/.test(c[0])) continue;
      const isUnit = c.length === 9;
      const ratio = Number(isUnit ? c[5] : c[4]);
      const digits = isUnit ? c[6] : c[5];
      if (!isUnit && !(c[0] in reference)) reference[c[0]] = ratio;
      const rel = ratio / reference[c[0]];
      const digitsRefused = !/^0\/\d+$/.test(digits);
      const ratioRefused = rel < record.ratioFloor || rel > record.ratioCeiling;
      if (c.at(-1) === "pass") assert.equal(ratioRefused, false, `${name} ${line.trim()}: a passing row is refused by the ratio fractions`);
      else {
        failing++;
        if (!digitsRefused) ratioOnly++;
        assert.ok(digitsRefused || ratioRefused, `${name} ${line.trim()}: a failing row passes every check the record names`);
      }
    }
  }
  assert.ok(failing >= 150 && ratioOnly >= 1, `parsed ${failing} failing rows, ${ratioOnly} caught by the ratio alone`);
});

test("a global regexp gives the same answer on every call", () => {
  const text = "x = { LENGTH_RATIO_FLOOR: { default: 0.6 } };";
  const re = /FLOOR/gi;
  assert.equal(readSliceValue(text, re), 0.6);
  assert.equal(readSliceValue(text, re), 0.6);
});
