import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS_DIR, cleanupTrees, makeTree, runTool } from './testkit.mjs';
import { validRecord, recordFile, adrRepo } from './records-fixture.mjs';

const README = path.join('docs', 'adr', 'README.md');
const HEADER = '| Number | Title | Status | Record |';
const SEEDED = 'seeded stale text\n';
const STALE = { part: 'index-stale', path: 'docs/adr/README.md' };

const readReadme = (root) => fs.readFileSync(path.join(root, README), 'utf8');
const rows = (text) => text.split('\n').filter((l) => l.startsWith('| 0'))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
const generate = (root) => runTool('index.mjs', ['--json'], { cwd: root });
const check = (root) => runTool('index.mjs', ['--check', '--json'], { cwd: root });
const writeRecord = (root, name, text) => fs.writeFileSync(path.join(root, 'docs', 'adr', name), text);
const beta = () => validRecord({ title: 'Use beta', probe: 'beta', front: { status: 'proposed' } });
const one = (extra) => adrRepo({
  records: { [recordFile('0001')]: validRecord() },
  probes: ['alpha', 'beta'],
  extra,
});
const two = (extra) => adrRepo({
  records: { [recordFile('0001')]: validRecord(), [recordFile('0002', 'use-beta')]: beta() },
  probes: ['alpha', 'beta'],
  extra,
});

after(() => cleanupTrees());

describe('the generated index', () => {
  it('it lists every record with title, status and link', () => {
    const root = two();
    const res = generate(root);
    assert.equal(res.code, 0);
    assert.deepEqual(rows(readReadme(root)), [
      ['0001', 'Use alpha for fixtures', 'accepted', '[0001-fixture-title.md](0001-fixture-title.md)'],
      ['0002', 'Use beta', 'proposed', '[0002-use-beta.md](0002-use-beta.md)'],
    ]);
  });

  it('the rows are sorted by number whatever the file order', () => {
    const root = adrRepo({
      records: {
        '0010-ten.md': validRecord({ title: 'Ten', probe: 'ten' }),
        '0002-two.md': validRecord({ title: 'Two', probe: 'two' }),
        '0007-seven.md': validRecord({ title: 'Seven', probe: 'seven' }),
      },
      probes: ['ten', 'two', 'seven'],
    });
    assert.equal(generate(root).code, 0);
    assert.deepEqual(rows(readReadme(root)).map((r) => r[0]), ['0002', '0007', '0010']);
  });

  it('the template and the readme are not records', () => {
    const root = one();
    assert.ok(fs.existsSync(path.join(root, 'docs', 'adr', '0000-template.md')));
    assert.equal(generate(root).code, 0);
    assert.equal(generate(root).code, 0);
    const numbers = rows(readReadme(root)).map((r) => r[0]);
    assert.ok(!numbers.includes('0000'));
    assert.deepEqual(numbers, ['0001']);
  });

  it('the output is stable', () => {
    const root = two();
    assert.equal(generate(root).code, 0);
    const first = readReadme(root);
    assert.equal(generate(root).code, 0);
    const second = readReadme(root);
    assert.equal(second, first);
    assert.ok(first.endsWith('\n'));
    assert.ok(!first.endsWith('\n\n'));
    assert.equal(first.split('\n')[0], '# Architecture decision records');
  });

  it('generation replaces a seeded README', () => {
    const seeded = two({
      'docs/adr/README.md': 'OLD CONTENT THAT MUST GO\n| 0099 | stale | accepted | x |\n',
    });
    const clean = two();
    assert.equal(generate(seeded).code, 0);
    assert.equal(generate(clean).code, 0);
    const text = readReadme(seeded);
    assert.ok(!text.includes('OLD CONTENT'));
    assert.ok(!rows(text).some((r) => r[0] === '0099'));
    assert.equal(text, readReadme(clean));
  });

  it('a repository with no records gets an index with no rows', () => {
    const root = adrRepo({ records: {}, probes: [] });
    const res = generate(root);
    assert.equal(res.code, 0);
    const text = readReadme(root);
    assert.deepEqual(rows(text), []);
    assert.ok(text.split('\n').includes(HEADER));
    assert.equal(check(root).code, 0);
  });
});

describe('the stale check', () => {
  it('a fresh index passes', () => {
    const root = two();
    assert.equal(generate(root).code, 0);
    const res = check(root);
    assert.equal(res.code, 0);
    assert.equal(res.json.ok, true);
    assert.deepEqual(res.json.findings, []);
  });

  const changes = [
    ['the status changes',
      (root) => writeRecord(root, recordFile('0001'), validRecord({ front: { status: 'superseded' } })),
      [['0001', 'Use alpha for fixtures', 'superseded']]],
    ['the title changes',
      (root) => writeRecord(root, recordFile('0001'), validRecord({ title: 'Another title' })),
      [['0001', 'Another title', 'accepted']]],
    ['a record is added',
      (root) => writeRecord(root, recordFile('0002', 'use-beta'), beta()),
      [['0001', 'Use alpha for fixtures', 'accepted'], ['0002', 'Use beta', 'proposed']]],
  ];
  for (const [name, change, expected] of changes) {
    it(`the check fails after a change, then passes after regeneration: ${name}`, () => {
      const root = one();
      assert.equal(generate(root).code, 0);
      change(root);
      const stale = check(root);
      assert.equal(stale.code, 1);
      assert.equal(stale.json.ok, false);
      assert.deepEqual(stale.json.findings, [STALE]);
      assert.equal(generate(root).code, 0);
      assert.equal(check(root).code, 0);
      assert.deepEqual(rows(readReadme(root)).map((r) => r.slice(0, 3)), expected);
    });
  }

  it('the check fails when the index is missing and does not create it', () => {
    const root = one();
    const res = check(root);
    assert.equal(res.code, 1);
    assert.equal(res.json.ok, false);
    assert.deepEqual(res.json.findings, [STALE]);
    assert.equal(fs.existsSync(path.join(root, README)), false);
  });

  it('the check leaves a stale README byte-for-byte unchanged', () => {
    const root = one({ 'docs/adr/README.md': SEEDED });
    const before = fs.readFileSync(path.join(root, README));
    const res = check(root);
    assert.equal(res.code, 1);
    assert.deepEqual(res.json.findings, [STALE]);
    const after = fs.readFileSync(path.join(root, README));
    assert.ok(Buffer.isBuffer(after));
    assert.ok(after.equals(before));
    assert.equal(after.toString('utf8'), SEEDED);
  });
});

describe('the tool cannot judge', () => {
  it('a record without front matter', () => {
    const root = one({
      'docs/adr/0003-broken.md': '# Broken\n\nNo front matter here.\n',
      'docs/adr/README.md': SEEDED,
    });
    const res = generate(root);
    assert.equal(res.code, 2);
    assert.equal(res.json.ok, false);
    assert.equal(typeof res.json.error, 'string');
    assert.ok(res.json.error.length > 0);
    assert.equal(readReadme(root), SEEDED);
    assert.equal(check(root).code, 2);
  });

  it('a record without a title line', () => {
    const untitled = validRecord().replace(/^# .*$/m, 'Plain text, no title');
    assert.ok(!/^# /m.test(untitled));
    const root = one({ 'docs/adr/0003-untitled.md': untitled });
    const res = generate(root);
    assert.equal(res.code, 2);
    assert.equal(res.json.ok, false);
    assert.ok(res.json.error.length > 0);
    assert.equal(check(root).code, 2);
  });

  it('no docs/adr directory', () => {
    const root = makeTree({});
    const res = generate(root);
    assert.equal(res.code, 2);
    assert.equal(res.json.ok, false);
    assert.ok(res.json.error.length > 0);
    assert.equal(check(root).code, 2);
    assert.equal(fs.existsSync(path.join(root, 'docs')), false);
  });
});

describe('the real repository', () => {
  it('the committed index is current', () => {
    const res = check(path.resolve(TOOLS_DIR, '..', '..'));
    assert.equal(res.code, 0);
    assert.equal(res.json.ok, true);
  });
});
