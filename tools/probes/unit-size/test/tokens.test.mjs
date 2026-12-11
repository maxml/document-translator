import { test } from "node:test";
import assert from "node:assert/strict";
import { extractTokens, extractDigitGroups, compareTokens } from "../lib/tokens.mjs";

const keys = (text, lang) => extractTokens(text, lang).map((t) => t.key);
const NB = " ";

test("numbers are read by the convention of their language", () => {
  assert.deepEqual(keys("it weighs 1,500 grams and costs 3.5 dollars", "en"), ["1500", "3.5"]);
  assert.deepEqual(keys("es wiegt 1.500 gramm und kostet 3,5 euro", "de"), ["1500", "3.5"]);
  assert.deepEqual(keys(`\u0432\u0430\u0436\u0438\u0442\u044c 1${NB}500 \u0433\u0440\u0430\u043c\u0456\u0432 \u0456 \u043a\u043e\u0448\u0442\u0443\u0454 3,5 \u0434\u043e\u043b\u0430\u0440\u0430`, "uk"), ["1500", "3.5"]);
  assert.deepEqual(keys("\u0432\u0430\u0436\u0438\u0442\u044c 1 500 \u0433\u0440\u0430\u043c\u0456\u0432", "uk"), ["1500"]);
});

test("the same value compares equal across the pair, a changed value does not", () => {
  const src = extractTokens("it weighs 1,500 grams and costs 3.5 dollars", "en");
  const good = extractTokens(`\u0432\u0430\u0436\u0438\u0442\u044c 1${NB}500 \u0433\u0440\u0430\u043c\u0456\u0432 \u0456 \u043a\u043e\u0448\u0442\u0443\u0454 3,5 \u0434\u043e\u043b\u0430\u0440\u0430`, "uk");
  assert.equal(compareTokens(src, good).ok, true);
  const bad = extractTokens("\u0432\u0430\u0436\u0438\u0442\u044c 1,5 \u0433\u0440\u0430\u043c\u0456\u0432 \u0456 \u043a\u043e\u0448\u0442\u0443\u0454 3,5 \u0434\u043e\u043b\u0430\u0440\u0430", "uk");
  const r = compareTokens(src, bad);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["1500"]);
  assert.deepEqual(r.added, ["1.5"]);
});

test("identifiers with letters and digits are kept whole and compared exactly", () => {
  assert.deepEqual(keys("part AB-4471 of version v2.4.1 from newstest2013.", "en"), ["AB-4471", "v2.4.1", "newstest2013"]);
  const src = extractTokens("part AB-4471 and newstest2013", "en");
  assert.equal(compareTokens(src, extractTokens("\u0434\u0435\u0442\u0430\u043b\u044c AB-4471 \u0456 newstest2013", "uk")).ok, true);
  const lost = compareTokens(src, extractTokens("\u0434\u0435\u0442\u0430\u043b\u044c AB-4471 \u0456 newstest", "uk"));
  assert.equal(lost.ok, false);
  assert.deepEqual(lost.missing, ["newstest2013"]);
});

test("a digit inside an identifier is not also counted as a number", () => {
  assert.deepEqual(keys("part AB-4471", "en"), ["AB-4471"]);
});

test("the comparison is on multisets: a dropped repeat is a loss, order does not matter", () => {
  const src = extractTokens("7 and 7 and 9", "en");
  const out = extractTokens("9 7", "uk");
  const r = compareTokens(src, out);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["7"]);
  assert.deepEqual(r.added, []);
  assert.equal(compareTokens(src, extractTokens("9 7 7", "uk")).ok, true);
});

test("digit groups ignore separators and letters, so only lost or changed digits differ", () => {
  const groups = (text) => extractDigitGroups(text).map((t) => t.key);
  assert.deepEqual(groups("costs 3.5 and 1,500 and v2.4.1 and AB-4471"), ["35", "1500", "241", "4471"]);
  assert.deepEqual(groups(`costs 3,5 and 1${NB}500 and 1 500 and page 12`), ["35", "1500", "1500", "12"]);
  assert.deepEqual(groups("on page 9746 before 12 days"), ["9746", "12"]);
  assert.equal(extractDigitGroups("x 7").every((t) => t.kind === "digits"), true);
  const src = extractDigitGroups("costs 3.5 and 1,500 and newstest2013");
  assert.equal(compareTokens(src, extractDigitGroups("\u043a\u043e\u0448\u0442\u0443\u0454 3,5 \u0456 1 500 \u0456 nowstest2013")).ok, true);
  const lost = compareTokens(src, extractDigitGroups("\u043a\u043e\u0448\u0442\u0443\u0454 3,5 \u0456 1 500 \u0456 newstest"));
  assert.equal(lost.ok, false);
  assert.deepEqual(lost.missing, ["2013"]);
});

test("text without tokens compares ok, and an empty output loses every token", () => {
  assert.equal(compareTokens([], []).ok, true);
  const r = compareTokens(extractTokens("page 12", "en"), []);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ["12"]);
});
