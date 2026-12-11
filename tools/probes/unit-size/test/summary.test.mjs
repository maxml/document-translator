// The committed summaries are written by scripts: regenerating them gives the committed files byte for byte.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { summarize, readReports } from "../summarize.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const output = join(here, "..", "output");

test("regenerating ratio-summary.txt from the committed reports gives the committed file byte for byte", () => {
  const committed = readFileSync(join(output, "ratio-summary.txt"), "utf8");
  const files = readReports(output);
  assert.deepEqual(files.map((f) => f.name), ["report.txt", "report-seed-1.txt", "report-seed-2.txt", "report-seed-3.txt"]);
  assert.equal(summarize(files), committed);
  const cli = spawnSync(process.execPath, [join(here, "..", "summarize.mjs"), output], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, committed);
});

test("summarize counts the sweep rows of 2000 characters and more and stops at the units section", () => {
  const rep = (seed, rows) => ({ name: `r${seed}.txt`, text: `inputs: seed ${seed}, pairs a\n\nsweep: x\nhdr\n${rows.join("\n")}\n\nunits: y\nhdr\nen-de  2000  1  1  0.9  0/1  ok  pass\n` });
  const out = summarize([
    rep("s1", ["en-de  1500  1  1  0.9  0/1  ok  pass", "en-de  2000  1  1  0.55  0/1  ok  fail", "en-de  3000  1  1  0.62  0/1  ok  fail"]),
    rep("s2", ["en-uk  5000  1  1  0.01  0/1  ok  fail"]),
  ]);
  assert.match(out, /rows of 2000 characters and more: 3\n/);
  assert.match(out, /below 0\.6: 2\n/);
  assert.match(out, /not below 0\.6: en-de 3000 ratio 0\.62 \(seed s1\)\n$/);
  assert.throws(() => summarize([{ name: "x.txt", text: "no header\n" }]), /no inputs line/);
});

test("the committed punctuation counts are exactly what punctuation-rate.mjs --anonymous prints for these counts", () => {
  const committed = readFileSync(join(output, "punctuation-rate.txt"), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "punct-"));
  const mk = (name, words, sentences) => {
    const text = Array.from({ length: words }, (_, i) => (i % (words / sentences) === words / sentences - 1 ? "word." : "word")).join(" ");
    writeFileSync(join(dir, name), `WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n${text}\n`);
    return join(dir, name);
  };
  const run = spawnSync(process.execPath, [join(here, "..", "punctuation-rate.mjs"), "--anonymous", mk("a.vtt", 100, 10), mk("b.vtt", 200, 2)], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.trimEnd().split("\n");
  assert.equal(lines[0], committed.split("\n")[0], "header line is the one the committed file has");
  assert.deepEqual(lines.slice(1), ["track-a  100  10  10  10.0", "track-b  200  2  2  1.0"]);
  assert.match(committed, /^track-a {2}827 {2}130 {2}90 {2}15\.7$/m);
});
