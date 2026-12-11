// A version a record quotes is a product or package with its version.
// An ordinal label ("Situation 1") and a reference to another record ("Record 0005") are not versions.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupTrees, runTool } from './testkit.mjs';
import { validRecord, adrRepo } from './records-fixture.mjs';

after(cleanupTrees);

const FILE = '0001-fixture-title.md';
const check = (record) => runTool('check.mjs', ['--json'], { cwd: adrRepo({ records: { [FILE]: record } }) });
const ctx = (s) => validRecord({ sections: { 'Context and problem statement': s } });
const registry = (r) => r.json.findings.filter((f) => f.part === 'registry-date');

describe('registry dates are asked only for versions', () => {
  for (const line of [
    'Situation 1: the other worker already completed the item. With the fence on, the stale worker A is refused: `{"ev":"refused","role":"A","step":"settled","code":"stale_attempt"}`.',
    'Situation 2: the other worker fetched the item and is still running. With the fence on, the refusal row for S2 is the S1 row ending `(state active)`.',
    '- Record 0005, data access with Prisma',
    '- Record 0011, ledger design',
    'Scenario 3: both workers start together.',
    '- Product names translated: Raspberry Pi 5 in LibreTranslate Ukrainian output; Grafana in OPUS-MT. Owners: DT-096 and DT-080.',
    '- Bad, they need an account or a paid key, none was run, and the public Lingva instance returned HTTP 403 on all 12 requests.',
  ]) {
    it(`no version is read from: ${line.slice(0, 40)}`, () => {
      const r = check(ctx(line));
      assert.deepEqual(registry(r), [], JSON.stringify(registry(r)));
    });
  }

  for (const line of [
    'The queue library is pg-boss 12.41.0 for the whole run.',
    'Situation 1: the queue library is pg-boss 12.41.0 for the whole run.',
    '- Record 0005, data access with Prisma 7.',
    'We used PostgreSQL 17 for the queue.',
    '- Bad, the public instance returned HTTP 403 and pg-boss 12.41.0 was used.',
  ]) {
    it(`a version is still found in: ${line.slice(0, 40)}`, () => {
      assert.equal(registry(check(ctx(line))).length, 1);
    });
  }
});
