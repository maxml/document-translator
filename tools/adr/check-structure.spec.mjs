import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { TOOLS_DIR, cleanupTrees, makeTree, runTool } from './testkit.mjs';
import {
  SECTION_NAMES, DECISION_SUBSECTIONS, validRecord, validTemplate, adrRepo,
} from './records-fixture.mjs';

after(cleanupTrees);

const run = (cwd, args) => runTool('check.mjs', args, { cwd });
const lower = (s) => String(s).toLowerCase();

// Swap two lines of a text, each found by its prefix.
function swapLines(text, a, b) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.startsWith(a));
  const j = lines.findIndex((l) => l.startsWith(b));
  assert.ok(i >= 0 && j >= 0 && i !== j, `fixture lacks ${a} or ${b}`);
  [lines[i], lines[j]] = [lines[j], lines[i]];
  return lines.join('\n');
}

describe('the template check', () => {
  const check = (template) => run(adrRepo({ template }), ['--template', '--json']);
  const expectOneFinding = (res, needle) => {
    assert.equal(res.code, 1);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.findings.length, 1);
    const [finding] = res.json.findings;
    assert.equal(finding.record, '0000-template.md');
    assert.equal(finding.part, 'template');
    assert.ok(lower(finding.detail).includes(lower(needle)), `detail "${finding.detail}" lacks "${needle}"`);
  };

  it('accepts the default template', () => {
    const res = run(adrRepo(), ['--template', '--json']);
    assert.equal(res.code, 0);
    assert.equal(res.json.ok, true);
    assert.deepEqual(res.json.findings, []);
  });

  for (const name of [...SECTION_NAMES, ...DECISION_SUBSECTIONS]) {
    it(`reports the missing section "${name}"`, () => {
      const res = check(validTemplate({ sections: { [name]: null } }));
      if (name !== 'Decision outcome') return expectOneFinding(res, name);
      // Removing the parent also removes its four subsections: several findings are right.
      assert.equal(res.code, 1);
      assert.ok(res.json.findings.some((f) => f.part === 'template' && lower(f.detail).includes(lower(name))));
    });
  }

  for (const field of ['status', 'deciders', 'date', 'confidence']) {
    it(`reports the missing front matter field ${field}`, () => {
      expectOneFinding(check(validTemplate({ front: { [field]: null } })), field);
    });
  }

  const orderCases = [
    ['sections', '## Not tested', '## Known differences not measured'],
    ['front matter lines', 'status:', 'deciders:'],
    ['subsections', '### Measured rows for the choice', '### Measured rows against the choice'],
  ];
  for (const [label, a, b] of orderCases) {
    it(`reports ${label} in the wrong order`, () => {
      const res = check(swapLines(validTemplate(), a, b));
      assert.equal(res.code, 1);
      assert.ok(res.json.findings.some((f) => lower(f.detail).includes('order')));
    });
  }

  const bodyCases = [
    ['a Bad line', { Consequences: '- Good, it works' }, 'bad'],
    ['a Good line', { Consequences: '- Bad, it costs' }, 'good'],
    ['a Rejected because line', { 'Pros and cons of the options': '### Option A\n- Pros, it is fast' }, 'rejected'],
  ];
  for (const [label, sections, word] of bodyCases) {
    it(`reports a template without ${label}`, () => {
      expectOneFinding(check(validTemplate({ sections })), word);
    });
  }

  it('exits 2 when there is no template file', () => {
    const res = run(makeTree({}), ['--template', '--json']);
    assert.equal(res.code, 2);
    assert.equal(res.json.ok, false);
    assert.equal(typeof res.json.error, 'string');
    assert.ok(res.json.error.length > 0);
  });

  it('accepts the real repository template', () => {
    const root = path.resolve(TOOLS_DIR, '..', '..');
    const res = run(root, ['--template', '--json']);
    assert.equal(res.code, 0);
    assert.equal(res.json.ok, true);
  });
});

describe('the require check', () => {
  const TITLES = {
    guarantee: 'Guarantee', 'double-billing': 'Double billing', 'kill-return-time': 'Kill return time',
    'fence-parts': 'Fence parts', 'both-situations': 'Both situations', 'library-source': 'Library source',
    'app-role': 'App role', 'call-identity': 'Call identity', 'outcome-unknown': 'Outcome unknown',
  };
  const QUEUE_IDS = ['guarantee', 'double-billing', 'kill-return-time', 'fence-parts', 'both-situations', 'library-source'];
  const LEDGER_IDS = ['app-role', 'call-identity', 'outcome-unknown'];
  const section = (heading, body = 'One line of text.') => `\n${heading}\n${body}\n`;
  const recordWith = (ids) => validRecord() + ids.map((id) => section(`### ${TITLES[id]}`)).join('');
  const requireIds = (records, number, ids, extra = {}) =>
    run(adrRepo({ records, ...extra }), ['--require', number, ids, '--json']);
  const queue = (text) => ({ '0004-queue.md': text });
  const only = (res, expected) => {
    assert.equal(res.code, 1);
    assert.equal(res.json.ok, false);
    assert.deepEqual(res.json.findings, expected);
  };

  for (const [file, ids] of [
    ['0004-queue.md', QUEUE_IDS], ['0011-ledger.md', LEDGER_IDS],
  ]) {
    it(`accepts ${file} when every required id is stated`, () => {
      const res = requireIds({ [file]: recordWith(ids) }, file.slice(0, 4), ids.join(','));
      assert.equal(res.code, 0);
      assert.equal(res.json.ok, true);
      assert.deepEqual(res.json.findings, []);
    });
  }

  for (const omitted of QUEUE_IDS) {
    it(`reports ${omitted} as missing when its heading is absent`, () => {
      const text = recordWith(QUEUE_IDS.filter((id) => id !== omitted));
      const res = requireIds(queue(text), '0004', QUEUE_IDS.join(','));
      only(res, [{ record: '0004-queue.md', part: omitted, detail: 'missing' }]);
    });
  }

  const emptyCases = [
    ['a heading followed by the next heading', '\n### Guarantee\n### Other\nSome text.\n'],
    ['a heading followed by blank lines', '\n### Guarantee\n\n   \n\n### Other\nSome text.\n'],
    ['a heading at the end of the record', '\n### Guarantee\n\n\n'],
  ];
  for (const [label, tail] of emptyCases) {
    it(`reports empty for ${label}`, () => {
      const res = requireIds(queue(validRecord() + tail), '0004', 'guarantee');
      only(res, [{ record: '0004-queue.md', part: 'guarantee', detail: 'empty' }]);
    });
  }

  it('does not count a mention without a heading', () => {
    const text = validRecord() + '\nguarantee: at least once\n';
    const res = requireIds(queue(text), '0004', 'guarantee');
    only(res, [{ record: '0004-queue.md', part: 'guarantee', detail: 'missing' }]);
  });

  for (const heading of ['## KILL RETURN TIME', '#### Kill return time']) {
    it(`accepts "${heading}" as kill-return-time`, () => {
      const res = requireIds(queue(validRecord() + section(heading)), '0004', 'kill-return-time');
      assert.equal(res.code, 0);
      assert.equal(res.json.ok, true);
    });
  }

  it('requires the text to sit under its own heading', () => {
    const text = validRecord() + '\n### Guarantee\n' + section('### Double billing');
    const res = requireIds(queue(text), '0004', 'guarantee,double-billing');
    only(res, [{ record: '0004-queue.md', part: 'guarantee', detail: 'empty' }]);
  });

  it('reads only the named record', () => {
    const records = {
      '0004-queue.md': recordWith(QUEUE_IDS),
      '0011-ledger.md': validRecord({ probe: 'beta' }),
    };
    const res = requireIds(records, '0011', 'guarantee', { probes: ['alpha', 'beta'] });
    only(res, [{ record: '0011-ledger.md', part: 'guarantee', detail: 'missing' }]);
  });

  it('reports an unknown record number', () => {
    const res = run(adrRepo(), ['--require', '0099', 'guarantee', '--json']);
    assert.equal(res.code, 1);
    assert.equal(res.json.findings.length, 1);
    assert.equal(res.json.findings[0].record, '0099');
    assert.equal(res.json.findings[0].part, 'record-missing');
  });

  for (const [label, args] of [
    ['no ids argument', ['--require', '0004', '--json']],
    ['an empty ids argument', ['--require', '0004', '', '--json']],
  ]) {
    it(`exits 2 with ${label}`, () => {
      const res = run(adrRepo({ records: queue(recordWith(QUEUE_IDS)) }), args);
      assert.equal(res.code, 2);
      assert.equal(res.json.ok, false);
      assert.ok(typeof res.json.error === 'string' && res.json.error.length > 0);
    });
  }
});
