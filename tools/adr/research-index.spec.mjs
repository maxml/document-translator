import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS_DIR, cleanupTrees, makeTree, runTool } from './testkit.mjs';
import { validRecord } from './records-fixture.mjs';

const TOOL = 'research-index.mjs';
const README = 'docs/research/README.md';
const REPORT_PATH = 'docs/research/queue/report.md';
const ALPHA = 'tools/probes/alpha';
const REPORT = '# Queue\n\n## Sources\n- https://example.invalid/queue\n';
const RUN_SH = '#!/bin/sh\nexit 0\n';

function base() {
  return {
    [REPORT_PATH]: REPORT,
    'tools/probes/alpha/run.sh': RUN_SH,
    'tools/probes/alpha/output/result.txt': 'row 1\n',
    'docs/review/round-1.md': '# Round 1\n',
    'docs/adr/0001-fixture-title.md': validRecord({ probe: 'alpha' }),
  };
}

function probe(name) {
  return {
    [`tools/probes/${name}/run.sh`]: RUN_SH,
    [`tools/probes/${name}/output/out.txt`]: 'data\n',
  };
}

function put(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function generate(root) {
  const result = runTool(TOOL, [], { cwd: root });
  assert.equal(result.code, 0);
  return result;
}

function check(root) {
  return runTool(TOOL, ['--check', '--json'], { cwd: root });
}

function passes(root) {
  const result = check(root);
  assert.equal(result.code, 0);
  assert.equal(result.json.ok, true);
  assert.deepEqual(result.json.findings, []);
  return result;
}

function partsOf(result) {
  assert.ok(result.json, 'the tool must print JSON');
  const order = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  return result.json.findings
    .map((finding) => [finding.part, finding.path])
    .sort((a, b) => order(a[0], b[0]) || order(a[1], b[1]));
}

function has(pairs, part, rel) {
  return pairs.some(([p, r]) => p === part && r === rel);
}

function readIndex(root) {
  return fs.readFileSync(path.join(root, README), 'utf8');
}

function linesWith(text, needle) {
  return text.split('\n').filter((line) => line.includes(needle));
}

after(() => cleanupTrees());

describe('the generated research index', () => {
  it('it lists every report, probe and review round once', () => {
    const root = makeTree(base());
    generate(root);
    const text = readIndex(root);
    assert.equal(linesWith(text, 'docs/research/queue/report.md').length, 1);
    assert.equal(linesWith(text, 'tools/probes/alpha/run.sh').length, 1);
    assert.equal(linesWith(text, 'docs/review/round-1.md').length, 1);
    assert.equal(text.split('\n')[0], '# Research and probes');
  });

  it('it is stable and replaces a seeded file', () => {
    const root = makeTree({ ...base(), [README]: 'OLD TEXT\n' });
    generate(root);
    const first = fs.readFileSync(path.join(root, README));
    generate(root);
    const second = fs.readFileSync(path.join(root, README));
    assert.ok(!first.toString('utf8').includes('OLD TEXT'));
    assert.ok(first.equals(second));
  });

  it('several items are sorted by name', () => {
    const mention = 'tools/probes/a-probe/run.sh tools/probes/b-probe/run.sh\n';
    const root = makeTree({
      'docs/research/b-topic/report.md': REPORT,
      'docs/research/a-topic/report.md': REPORT + mention,
      ...probe('b-probe'),
      ...probe('a-probe'),
    });
    generate(root);
    const lines = readIndex(root).split('\n');
    const at = (needle) => lines.findIndex((line) => line.includes(needle));
    assert.ok(at('docs/research/a-topic/report.md') >= 0);
    assert.ok(at('docs/research/a-topic/report.md') < at('docs/research/b-topic/report.md'));
    assert.ok(at('tools/probes/a-probe/run.sh') >= 0);
    assert.ok(at('tools/probes/a-probe/run.sh') < at('tools/probes/b-probe/run.sh'));
  });
});

describe('the check', () => {
  it('a fresh index passes', () => {
    const root = makeTree(base());
    generate(root);
    passes(root);
  });

  const mutations = [
    {
      name: 'a deleted run.sh',
      mutate: (root) => fs.rmSync(path.join(root, ALPHA, 'run.sh')),
      part: 'probe-run-sh',
      rel: ALPHA,
    },
    {
      name: 'an emptied output directory',
      mutate: (root) => fs.rmSync(path.join(root, ALPHA, 'output/result.txt')),
      part: 'probe-output',
      rel: ALPHA,
    },
    {
      name: 'an empty output file',
      mutate: (root) => put(root, `${ALPHA}/output/result.txt`, ''),
      part: 'probe-output',
      rel: ALPHA,
    },
    {
      name: 'an unreferenced probe',
      mutate: (root) => {
        for (const [rel, text] of Object.entries(probe('orphan'))) put(root, rel, text);
      },
      part: 'probe-unreferenced',
      rel: 'tools/probes/orphan',
    },
    {
      name: 'a report without sources',
      mutate: (root) => put(root, REPORT_PATH, '# Queue\n\n## Sources\n'),
      part: 'report-sources',
      rel: REPORT_PATH,
    },
    {
      name: 'a report without a Sources heading',
      mutate: (root) => put(root, REPORT_PATH, '# Queue\n\nNothing cited.\n'),
      part: 'report-sources',
      rel: REPORT_PATH,
    },
  ];

  for (const { name, mutate, part, rel } of mutations) {
    it(`${name} is reported as ${part}`, () => {
      const root = makeTree(base());
      generate(root);
      passes(root);
      mutate(root);
      const result = check(root);
      assert.equal(result.code, 1);
      assert.equal(result.json.ok, false);
      assert.ok(has(partsOf(result), part, rel));
    });
  }

  it('references: a probe named only by a record or only by a report counts', () => {
    const root = makeTree({
      ...base(),
      [REPORT_PATH]: `${REPORT}See tools/probes/beta/run.sh.\n`,
      ...probe('beta'),
      ...probe('gamma'),
      'docs/adr/0002-second.md': validRecord({ probe: 'gamma' }),
    });
    generate(root);
    const result = check(root);
    const pairs = partsOf(result);
    assert.ok(!has(pairs, 'probe-unreferenced', 'tools/probes/beta'));
    assert.ok(!has(pairs, 'probe-unreferenced', 'tools/probes/gamma'));
    assert.equal(result.code, 0);
  });

  it('a probe name that is a prefix of another is not referred to', () => {
    const root = makeTree({
      [REPORT_PATH]: `${REPORT}Run tools/probes/ab/run.sh now.\n`,
      ...probe('a'),
      ...probe('ab'),
    });
    const result = check(root);
    const pairs = partsOf(result);
    assert.equal(result.code, 1);
    assert.ok(has(pairs, 'probe-unreferenced', 'tools/probes/a'));
    assert.ok(!has(pairs, 'probe-unreferenced', 'tools/probes/ab'));
  });

  it('a missing or stale index fails and the check does not write', () => {
    const missing = makeTree(base());
    const first = check(missing);
    assert.equal(first.code, 1);
    assert.ok(has(partsOf(first), 'index-stale', README));
    assert.equal(fs.existsSync(path.join(missing, README)), false);

    const stale = makeTree(base());
    generate(stale);
    put(stale, 'docs/review/round-2.md', '# Round 2\n');
    const before = fs.readFileSync(path.join(stale, README));
    const second = check(stale);
    assert.equal(second.code, 1);
    assert.ok(has(partsOf(second), 'index-stale', README));
    assert.ok(before.equals(fs.readFileSync(path.join(stale, README))));
    generate(stale);
    passes(stale);
    assert.equal(linesWith(readIndex(stale), 'docs/review/round-2.md').length, 1);

    const seeded = makeTree({ ...base(), [README]: 'seeded stale text\n' });
    const third = check(seeded);
    assert.equal(third.code, 1);
    assert.ok(has(partsOf(third), 'index-stale', README));
    assert.equal(readIndex(seeded), 'seeded stale text\n');
  });

  it('the rerun command of a new probe reaches the index', () => {
    const root = makeTree({
      ...base(),
      [REPORT_PATH]: `${REPORT}Rerun tools/probes/delta/run.sh to verify.\n`,
      ...probe('delta'),
    });
    generate(root);
    assert.equal(linesWith(readIndex(root), 'tools/probes/delta/run.sh').length, 1);
    passes(root);
  });
});

describe('the real repository', () => {
  it('has a current research index', () => {
    const cwd = path.resolve(TOOLS_DIR, '..', '..');
    const result = runTool(TOOL, ['--check', '--json'], { cwd });
    assert.equal(result.code, 0);
    assert.equal(result.json.ok, true);
  });
});
