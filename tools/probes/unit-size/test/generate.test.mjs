import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeInput, splitAtWords } from "../lib/generate.mjs";
import { extractTokens } from "../lib/tokens.mjs";

const phrases = JSON.parse(readFileSync(new URL("../samples/phrases.json", import.meta.url), "utf8"));

test("the same seed gives the same text and another seed gives another", () => {
  const a = makeInput(phrases, { lang: "en", length: 1500, seed: 7 });
  assert.equal(a, makeInput(phrases, { lang: "en", length: 1500, seed: 7 }));
  assert.notEqual(a, makeInput(phrases, { lang: "en", length: 1500, seed: 8 }));
});

test("the text is at most the length, ends at a word, and is close to the length", () => {
  for (const lang of ["en", "de", "uk"]) {
    for (const length of [100, 777, 5000]) {
      const t = makeInput(phrases, { lang, length, seed: 1 });
      assert.ok(t.length <= length, `${lang} ${length}: ${t.length}`);
      assert.ok(t.length >= length - 40, `${lang} ${length}: ${t.length}`);
      assert.equal(t, t.trim());
    }
  }
});

test("a shorter input is a prefix of a longer one for the same seed", () => {
  for (const lang of ["en", "de", "uk"]) {
    const long = makeInput(phrases, { lang, length: 5000, seed: 3 });
    for (const n of [100, 500, 1000, 3000]) {
      assert.ok(long.startsWith(makeInput(phrases, { lang, length: n, seed: 3 })));
    }
  }
});

test("the text has no punctuation outside numbers and identifiers, and no placeholder is left", () => {
  for (const lang of ["en", "de", "uk"]) {
    const t = makeInput(phrases, { lang, length: 5000, seed: 1 });
    assert.ok(!/[{}]/.test(t));
    const stripped = t.split(" ").filter((w) => !/\d/.test(w)).join(" ");
    assert.ok(!/[.,;:!?"'()]/.test(stripped), `${lang}: ${stripped.match(/.{0,10}[.,;:!?"'()].{0,10}/)}`);
    assert.equal(stripped, stripped.toLowerCase());
  }
});

test("a 5000 character input holds several numbers and identifiers of every kind", () => {
  for (const lang of ["en", "de", "uk"]) {
    const t = makeInput(phrases, { lang, length: 5000, seed: 1 });
    const tokens = extractTokens(t, lang);
    assert.ok(tokens.filter((x) => x.kind === "number").length >= 10, lang);
    assert.ok(tokens.filter((x) => x.kind === "identifier").length >= 5, lang);
    assert.ok(tokens.some((x) => x.key.length >= 4 && /^\d+$/.test(x.key)), `${lang}: a number with a thousands separator`);
    assert.ok(tokens.some((x) => /^\d+\.\d+$/.test(x.key)), `${lang}: a decimal`);
  }
});

test("a thousands separator is never a plain space, so a cut at a space cannot split a number", () => {
  const t = makeInput(phrases, { lang: "uk", length: 5000, seed: 1 });
  assert.ok(/\d \d{3}/.test(t));
  assert.ok(!/\d \d{3}(?!\d)/.test(t));
});

test("splitAtWords cuts at spaces only, keeps every character once and in order, and respects the maximum", () => {
  const t = makeInput(phrases, { lang: "en", length: 5000, seed: 2 });
  for (const max of [100, 300, 700]) {
    const parts = splitAtWords(t, max);
    assert.ok(parts.length >= Math.ceil(t.length / max));
    assert.ok(parts.every((p) => p.length <= max && p.length > 0));
    assert.equal(parts.join(" "), t);
    assert.ok(parts.every((p) => p === p.trim()));
  }
  assert.deepEqual(splitAtWords("one two", 100), ["one two"]);
  assert.deepEqual(splitAtWords("", 10), []);
});

test("a word longer than the maximum is cut at the maximum rather than looping", () => {
  assert.deepEqual(splitAtWords("abcdefghij kl", 4), ["abcd", "efgh", "ij", "kl"]);
});
