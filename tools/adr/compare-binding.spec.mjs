// --compare-output binds every table row to the lines of the committed output that hold its numbers.
// A number that differs from those lines is reported, also when the same value occurs elsewhere in the output.
// The output files are byte-identical copies of a real committed probe run.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS_DIR, cleanupTrees, runTool } from './testkit.mjs';
import { validRecord, adrRepo } from './records-fixture.mjs';

after(cleanupTrees);

const FILE = '0001-fixture-title.md';
const read = (name) => fs.readFileSync(path.join(TOOLS_DIR, 'fixtures', 'pdf-engine-output', name), 'utf8');
const probe = () => ({
  'tools/probes/pdf-engine/run.sh': '#!/bin/sh\nexit 0\n',
  'tools/probes/pdf-engine/output/ranges.txt': read('ranges.txt'),
  'tools/probes/pdf-engine/output/identity.txt': read('identity.txt'),
});
const table = (rows) => ['| Question | Option | Result | Output |', '| --- | --- | --- | --- |', ...rows].join('\n');
const compare = (rows, extra = probe()) => runTool('check.mjs', ['--json', '--compare-output', '0001'], {
  cwd: adrRepo({
    records: { [FILE]: validRecord({ probe: 'pdf-engine', sections: { 'Questions asked and results': table(rows) } }) },
    probes: [],
    extra,
  }),
});
const details = (r) => r.json.findings.filter((f) => f.part === 'compare-output').map((f) => f.detail);

// The true rows of a real record, one fact per row, each with the lines it comes from.
const Q7A = (n = '203.1') => `| Q7 whole file | pdf2zh-next | The whole file took ${n} s for 9 pages. | ranges.txt:RESULT label=whole; ranges.txt:whole: rc=0 |`;
const Q7B = (n = '91.6') => `| Q7 three ranges | pdf2zh-next | Three ranges of three pages took ${n} s, 56.5 s and 58.8 s. | ranges.txt:range 1-3:; ranges.txt:range 4-6:; ranges.txt:range 7-9: |`;
const Q7C = (n = '206.9') => `| Q7 sum | pdf2zh-next | The three ranges took ${n} s in total. | ranges.txt:sum of range seconds |`;
const Q8 = (n = '0') => `| Q8 killed run | pdf2zh-next | Killed after 10 strings had been sent; exit was 137, with ${n} output PDFs. | ranges.txt:killed: |`;
const Q11 = (n = '3') => `| Q11 identity | pdf2zh-next | At most ${n} requests were made for one string. | identity.txt:most_requests_for_one_string |`;

describe('compare-output binds a row to the output lines it cites', () => {
  it('true rows, each with the lines its numbers come from, give no difference', () => {
    const r = compare([Q7A(), Q7B(), Q7C(), Q8(), Q11()]);
    assert.equal(r.code, 0, JSON.stringify(r.json));
  });

  it('a number changed to a value found elsewhere in the same file is reported (killed run: 2 output PDFs)', () => {
    const r = compare([Q8('2')]);
    assert.equal(r.code, 1);
    assert.match(details(r).join('\n'), /row 1/);
    assert.match(details(r).join('\n'), /\b2\b/);
  });

  it('a total changed to the time of one range is reported (totalling 91.6 s)', () => {
    const r = compare([Q7C('91.6')]);
    assert.equal(r.code, 1);
    assert.match(details(r).join('\n'), /91\.6/);
  });

  it('a count changed to another count of the same output is reported (3 changed to 16)', () => {
    const r = compare([Q11('16')]);
    assert.equal(r.code, 1);
  });

  it('a number that occurs nowhere in the output is reported', () => {
    assert.equal(compare([Q7A('204.2')]).code, 1);
  });

  it('the finding names the row and the cited lines', () => {
    const r = compare([Q7A(), Q8('2')]);
    assert.match(details(r)[0], /row 2/);
    assert.match(details(r)[0], /ranges\.txt/);
  });

  it('a row that quotes numbers and cites no output is reported', () => {
    const r = compare(['| Q7 whole file | pdf2zh-next | The whole file took 203.1 s. | |']);
    assert.equal(r.code, 1);
    assert.match(details(r).join('\n'), /row 1.*no output/i);
  });

  it('a table without an Output column is reported for a row with numbers', () => {
    const r = runTool('check.mjs', ['--json', '--compare-output', '0001'], {
      cwd: adrRepo({
        records: { [FILE]: validRecord({ probe: 'pdf-engine', sections: { 'Questions asked and results':
          '| Question | Option | Result |\n| --- | --- | --- |\n| Q7 whole | pdf2zh-next | 203.1 s |' } }) },
        probes: [],
        extra: probe(),
      }),
    });
    assert.equal(r.code, 1);
    assert.ok(details(r).length > 0);
  });

  it('a row that quotes no number needs no output', () => {
    assert.equal(compare(['| Q9 outcome | pdf2zh-next | It came back. | |']).code, 0);
  });

  it('a cited needle that is on no line is reported', () => {
    const r = compare(['| Q7 | pdf2zh-next | 203.1 s | ranges.txt:no such line anywhere |']);
    assert.equal(r.code, 1);
    assert.match(details(r).join('\n'), /no line/i);
  });

  it('a cited file that does not exist is reported', () => {
    const r = compare(['| Q7 | pdf2zh-next | 203.1 s | missing.txt:RESULT label=whole |']);
    assert.equal(r.code, 1);
    assert.match(details(r).join('\n'), /missing\.txt/);
  });

  it('a line range beyond the file is reported', () => {
    assert.equal(compare(['| Q7 | pdf2zh-next | 203.1 s | ranges.txt:90-95 |']).code, 1);
  });

  it('a line range that holds the numbers passes', () => {
    assert.equal(compare(['| Q7 | pdf2zh-next | 203.1 s for 9 pages | ranges.txt:2-3 |']).code, 0);
  });

  it('a citation that binds most of the file is reported, so a row cannot cite everything', () => {
    const r = compare(['| Q7 | pdf2zh-next | 203.1 s | ranges.txt:1-37 |']);
    assert.equal(r.code, 1);
    assert.match(details(r).join('\n'), /lines/i);
  });

  it('a needle shorter than three characters is reported', () => {
    assert.equal(compare(['| Q7 | pdf2zh-next | 203.1 s | ranges.txt:s |']).code, 1);
  });

  it('a file name found in two probes of the record must carry the probe name', () => {
    const extra = {
      ...probe(),
      'tools/probes/other-probe/run.sh': '#!/bin/sh\nexit 0\n',
      'tools/probes/other-probe/output/ranges.txt': 'RESULT label=whole rc=0 seconds=999\n',
    };
    const rows = ['| Q7 | pdf2zh-next | 203.1 s | ranges.txt:RESULT label=whole |'];
    const section = table(rows);
    const run = (reproduce, cite) => runTool('check.mjs', ['--json', '--compare-output', '0001'], {
      cwd: adrRepo({
        records: { [FILE]: validRecord({ probe: 'pdf-engine', sections: {
          'Questions asked and results': section.replace('ranges.txt:', cite),
          Reproduce: reproduce,
        } }) },
        probes: [],
        extra,
      }),
    });
    const both = 'Run `tools/probes/pdf-engine/run.sh` and `tools/probes/other-probe/run.sh`.';
    const bare = run(both, 'ranges.txt:');
    assert.equal(bare.code, 1);
    assert.match(details(bare).join('\n'), /more than one probe/);
    assert.equal(run(both, 'pdf-engine/ranges.txt:').code, 0);
  });

  it('the file may be written with the probe name in front', () => {
    assert.equal(compare(['| Q7 | pdf2zh-next | 203.1 s | pdf-engine/ranges.txt:RESULT label=whole |']).code, 0);
  });
});
