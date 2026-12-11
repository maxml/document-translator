// Review round 1 of the unit-size probe: failing tests, one per finding.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecordValues } from "../compare-defaults.mjs";
import { runProbe } from "../probe.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "..", "compare-defaults.mjs");
const repo = join(here, "..", "..", "..", "..");
const realRecord = readFileSync(join(repo, "docs", "adr", "0019-unit-size-and-seams.md"), "utf8");
const report = readFileSync(join(here, "..", "output", "report.txt"), "utf8");

function seedRoot(unitsText, translateText) {
  const root = mkdtempSync(join(tmpdir(), "rev-r1-"));
  mkdirSync(join(root, "docs", "adr"), { recursive: true });
  writeFileSync(join(root, "docs", "adr", "0019-unit-size-and-seams.md"), realRecord);
  const slices = join(root, "packages", "config", "src", "slices");
  mkdirSync(slices, { recursive: true });
  writeFileSync(join(slices, "units.ts"), unitsText);
  writeFileSync(join(slices, "translate.ts"), translateText);
  return root;
}

const run = (root) => spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });

const goodTranslate = [
  "export const translate = {",
  "  LENGTH_RATIO_FLOOR: { default: 0.6 },",
  "  LENGTH_RATIO_CEILING: { default: 1.6 },",
  "};",
  "",
].join("\n");

// Finding 1: the slice reader takes the first line that mentions the key word,
// so a comment citing the record's value hides a different real default.
test("compare-defaults fails when the real unit default differs, even if a comment above it cites the record value", () => {
  const units = [
    "/** Maximum unit length in characters; record 0019 says 300. */",
    "export const units = {",
    "  UNIT_MAX_CHARS: { default: 250 },",
    "};",
    "",
  ].join("\n");
  const r = run(seedRoot(units, goodTranslate));
  assert.notEqual(r.status, 0, `real default 250 differs from record 300, but compare-defaults said:\n${r.stdout}${r.stderr}`);
});

test("compare-defaults reports the floor default, not a number from an unrelated line that contains the word floor", () => {
  const units = "export const units = {\n  UNIT_MAX_CHARS: { default: 300 },\n};\n";
  const translate = [
    "const round3 = (x: number) => Math.floor(x * 1000) / 1000;",
    goodTranslate,
  ].join("\n");
  const r = run(seedRoot(units, translate));
  assert.equal(r.status, 0, `every slice default equals the record, but compare-defaults said:\n${r.stdout}${r.stderr}`);
});

// Finding 2: record 0019 says the floor flags a unit that came back far too short
// and that a failed row is a fragment far below 0.6. The committed rows the probe
// itself classes as too short (ratio below 0.8 of the pair's reference ratio)
// include rows well above 0.6.
function sweepRows(text) {
  const rows = [];
  const section = text.split("\n\nunits:")[0];
  for (const line of section.split("\n")) {
    const cells = line.trim().split(/\s+/);
    if (cells.length < 8 || !/^[a-z]{2}-[a-z]{2}$/.test(cells[0])) continue;
    rows.push({ pair: cells[0], length: Number(cells[1]), ratio: Number(cells[4]), verdict: cells.at(-1) });
  }
  return rows;
}

test("every committed sweep row the probe classes as too short is below the record's ratio floor", () => {
  const { ratioFloor } = readRecordValues(realRecord);
  const rows = sweepRows(report);
  assert.ok(rows.length >= 60, `parsed ${rows.length} sweep rows`);
  const reference = {};
  for (const row of rows) if (!(row.pair in reference)) reference[row.pair] = row.ratio;
  const short = rows.filter((r) => r.ratio < reference[r.pair] * 0.8);
  assert.ok(short.length > 0);
  const missed = short.filter((r) => r.ratio >= ratioFloor).map((r) => `${r.pair} ${r.length} ratio ${r.ratio}`);
  assert.deepEqual(missed, [], `rows too short by the probe's own rule that the floor ${ratioFloor} lets through`);
});

// Finding 3: a unit row that fails only because the engine added digit groups is
// printed with a digits cell of 0/N, so the screen shows a fail with no cause.
let server;
let url;
let mode = "add";
before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body);
      let out = `${j.q} 4242`;
      if (mode === "pad") out = j.q.length > 1000 ? `${j.q} ${j.q.replace(/\d/g, "")}` : j.q;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ translatedText: out }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const phrases = JSON.parse(readFileSync(join(here, "..", "samples", "phrases.json"), "utf8"));

// Guard pins (green on the candidate): the verdict fails added digit groups and an
// out-of-range ratio. No test of the author goes red when either guard is removed.
test("guard: a row whose output adds digit groups fails the verdict", async () => {
  mode = "add";
  const r = await runProbe({ url, phrases, pairs: ["en-en"], lengths: [5000], units: [300], totalChars: 5000, seed: 1 });
  assert.equal(r.units[0].digitsMissing.length, 0);
  assert.ok(r.units[0].digitsAdded.length > 0);
  assert.equal(r.units[0].pass, false);
});

test("guard: a row whose ratio is far above the pair's reference fails the verdict with digits intact", async () => {
  mode = "pad";
  const r = await runProbe({ url, phrases, pairs: ["en-en"], lengths: [100, 3000], units: [3000], totalChars: 3000, seed: 1 });
  const long = r.sweep.find((row) => row.length === 3000);
  assert.equal(long.digitsOk, true);
  assert.ok(long.ratio > 1.5, `ratio ${long.ratio}`);
  assert.equal(long.pass, false);
  assert.equal(r.largestPass["en-en"], 100);
});

test("a row that fails because digit groups were added does not print a digits cell that reads as nothing wrong", async () => {
  mode = "add";
  const r = await runProbe({ url, phrases, pairs: ["en-en"], lengths: [5000], units: [300], totalChars: 5000, seed: 1 });
  const row = r.units[0];
  assert.equal(row.pass, false);
  assert.equal(row.digitsMissing.length, 0);
  assert.ok(row.digitsAdded.length > 0);
  const line = r.report.split("\n").find((l) => l.startsWith("en-en  300  "));
  assert.ok(line, r.report);
  assert.doesNotMatch(line, new RegExp(`\\s0/${row.digitsTotal}\\s`), `printed: ${line}`);
});
