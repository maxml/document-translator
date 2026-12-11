import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecordValues, readSliceValue } from "../compare-defaults.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "..", "compare-defaults.mjs");
const realRecord = join(here, "..", "..", "..", "..", "docs", "adr", "0019-unit-size-and-seams.md");

const recordText = `---
status: accepted
---
# 0019 Test record

### Unit maximum

Hard maximum of a unit: 300 characters.

### Ratio thresholds

Length ratio floor: 0.6.

Length ratio ceiling: 1.6.
`;

function units(value) {
  return `export const units = {\n  UNIT_MAX_CHARS: { comment: "hard maximum of a unit in characters", default: ${value} },\n};\n`;
}
function translate(floor, ceiling) {
  return `export const translate = {\n  LENGTH_RATIO_FLOOR: { comment: "lowest accepted ratio v2", default: ${floor} },\n  LENGTH_RATIO_CEILING: { comment: "highest accepted ratio", default: ${ceiling} },\n};\n`;
}

function seed({ unitsText, translateText, record = recordText }) {
  const root = mkdtempSync(join(tmpdir(), "cmp-defaults-"));
  mkdirSync(join(root, "docs", "adr"), { recursive: true });
  writeFileSync(join(root, "docs", "adr", "0019-unit-size-and-seams.md"), record);
  const slices = join(root, "packages", "config", "src", "slices");
  mkdirSync(slices, { recursive: true });
  if (unitsText !== undefined) writeFileSync(join(slices, "units.ts"), unitsText);
  if (translateText !== undefined) writeFileSync(join(slices, "translate.ts"), translateText);
  return root;
}

function run(root) {
  return spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });
}

test("the record reader parses the three value lines", () => {
  assert.deepEqual(readRecordValues(recordText), { unitMaximum: 300, ratioFloor: 0.6, ratioCeiling: 1.6 });
});

test("the record reader reads the committed record 0019", () => {
  assert.deepEqual(readRecordValues(readFileSync(realRecord, "utf8")), { unitMaximum: 150, ratioFloor: 0.8, ratioCeiling: 1.25 });
});

test("the record reader fails when a value line is missing", () => {
  assert.throws(() => readRecordValues(recordText.replace("Length ratio ceiling: 1.6.", "")), /ceiling/i);
});

test("the slice reader takes the default and ignores digits inside words", () => {
  assert.equal(readSliceValue(translate(0.6, 1.6), /FLOOR/), 0.6);
  assert.equal(readSliceValue(translate(0.6, 1.6), /CEILING/), 1.6);
  assert.equal(readSliceValue(units(300), /MAX/), 300);
  assert.equal(readSliceValue(units(300), /NOTHERE/), null);
});

test("slices with the same values exit 0", () => {
  const r = run(seed({ unitsText: units(300), translateText: translate(0.6, 1.6) }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("a different unit maximum exits non-zero and names the value", () => {
  const r = run(seed({ unitsText: units(400), translateText: translate(0.6, 1.6) }));
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /300/);
  assert.match(r.stdout + r.stderr, /400/);
});

test("a different ratio floor exits non-zero", () => {
  const r = run(seed({ unitsText: units(300), translateText: translate(0.3, 1.6) }));
  assert.notEqual(r.status, 0);
});

test("a different ratio ceiling exits non-zero", () => {
  const r = run(seed({ unitsText: units(300), translateText: translate(0.6, 2) }));
  assert.notEqual(r.status, 0);
});

test("a missing slice prints slice not present and exits 0", () => {
  const r = run(seed({}));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /slice not present/);
});

test("one missing slice is skipped and the other is still compared", () => {
  const ok = run(seed({ unitsText: units(300) }));
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /slice not present/);
  const bad = run(seed({ unitsText: units(250) }));
  assert.notEqual(bad.status, 0);
  const bad2 = run(seed({ translateText: translate(0.6, 3) }));
  assert.notEqual(bad2.status, 0);
});

test("a present slice without the value is a failure, not a pass", () => {
  const r = run(seed({ unitsText: "export const units = {};\n", translateText: translate(0.6, 1.6) }));
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /units\.ts/);
});

test("a missing record is an error, not a pass", () => {
  const root = seed({ unitsText: units(300), translateText: translate(0.6, 1.6), record: "" });
  const r = run(root);
  assert.notEqual(r.status, 0);
});
