import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { punctuationRate, trackText } from "../punctuation-rate.mjs";

const rolling = `WEBVTT
Kind: captions
Language: en

00:00:00.320 --> 00:00:01.550 align:start position:0%

Good<00:00:00.600><c> day</c><00:00:00.760><c> and</c><00:00:00.840><c> welcome.</c><00:00:01.480><c> In</c>

00:00:01.550 --> 00:00:01.560 align:start position:0%
Good day and welcome. In


00:00:01.560 --> 00:00:02.870 align:start position:0%
Good day and welcome. In
this<00:00:01.680><c> short</c><00:00:01.920><c> video,</c><00:00:02.160><c> we</c><00:00:02.320><c> go</c>
`;

const plain = `WEBVTT

1
00:00:00.000 --> 00:00:02.000
so today we look at the service

2
00:00:02.000 --> 00:00:04.000
and then we press the button
`;

test("trackText drops the header, the timing lines and the tags, and keeps each rolling line once", () => {
  const t = trackText(rolling);
  assert.equal(t, "Good day and welcome. In this short video, we go");
});

test("trackText keeps the lines of a plain track in order", () => {
  assert.equal(trackText(plain), "so today we look at the service and then we press the button");
});

test("the rate counts words, punctuation marks and sentence ends", () => {
  const r = punctuationRate("Good day and welcome. In this short video, we go");
  assert.equal(r.words, 10);
  assert.equal(r.marks, 2);
  assert.equal(r.sentenceEnds, 1);
  assert.equal(r.marksPer100Words, 20);
});

test("a text with no punctuation has rate 0 and no words gives 0 rather than NaN", () => {
  assert.equal(punctuationRate("so today we look at the service").marksPer100Words, 0);
  const e = punctuationRate("");
  assert.equal(e.words, 0);
  assert.equal(e.marksPer100Words, 0);
});

test("a decimal point and a dot inside an identifier are not punctuation marks", () => {
  const r = punctuationRate("version v2.4.1 costs 3.5 dollars");
  assert.equal(r.marks, 0);
  assert.equal(r.sentenceEnds, 0);
});

test("the script reads files from a directory path and prints one line per track", async () => {
  const dir = mkdtempSync(join(tmpdir(), "unit-size-vtt-"));
  writeFileSync(join(dir, "a.en.vtt"), rolling);
  writeFileSync(join(dir, "b.en.vtt"), plain);
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(process.execPath, [new URL("../punctuation-rate.mjs", import.meta.url).pathname, dir], { encoding: "utf8" });
  const lines = out.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^a\.en\.vtt\s+10\s+2\s+1\s+20\.0\s*$/);
  assert.match(lines[1], /^b\.en\.vtt\s+13\s+0\s+0\s+0\.0\s*$/);
});
