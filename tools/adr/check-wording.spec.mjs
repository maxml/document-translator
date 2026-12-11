import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { TOOLS_DIR, cleanupTrees, copyToolsDir, runTool } from './testkit.mjs';
import { validRecord, adrRepo } from './records-fixture.mjs';

const FILE = '0001-fixture-title.md';
const CLAIM = 'The options are equivalent.';
const TABLE_HEAD = '| Question | Option | Result |\n| --- | --- | --- |\n';
const ROW = '| Q1 does a killed worker return its item | alpha, beta | The options are equivalent on this question |';

const check = (record, tool = 'check.mjs') =>
  runTool(tool, ['--json'], { cwd: adrRepo({ records: { [FILE]: record } }) });
const withSection = (name, body) => validRecord({ sections: { [name]: body } });
const outcome = (text) => withSection('Decision outcome', `Chosen option: alpha. ${text}`);
const parts = (r) => r.json.findings.map((f) => f.part);
const toolWith = (wording) => {
  const root = copyToolsDir();
  const dir = path.join(root, 'tools', 'adr');
  if (wording === null) fs.rmSync(path.join(dir, 'wording.json'));
  else fs.writeFileSync(path.join(dir, 'wording.json'), wording);
  return path.join(dir, 'check.mjs');
};
const assertWording = (r, sentence) => {
  assert.equal(r.code, 1);
  assert.equal(r.json.ok, false);
  assert.deepEqual(parts(r), ['wording']);
  assert.equal(r.json.findings[0].record, FILE);
  assert.ok(r.json.findings[0].detail.toLowerCase().includes(sentence.toLowerCase()));
};

after(() => cleanupTrees());

describe('a general claim of equivalence and a sentence that dismisses the differences as a whole each fail with the sentence', () => {
  it('baseline: a valid record passes', () => {
    assert.equal(check(validRecord()).code, 0);
  });

  const sentences = [
    'The options are equivalent',
    'The options are interchangeable',
    'The options are similar',
    'The options are without advantages',
    'No difference decides',
    'These are not risks this product carries',
  ];
  for (const s of sentences) {
    it(`fails: ${s}`, () => {
      assertWording(check(outcome(`${s}.`)), s);
    });
  }

  it('ignores letter case when matching', () => {
    assertWording(check(outcome('THE OPTIONS ARE EQUIVALENT.')), 'The options are equivalent');
  });

  const places = [
    ['Context and problem statement', `We need a queue.\n${CLAIM}`],
    ['Links', `- ${CLAIM}`],
    ['Consequences', '- Good, the options are equivalent.\n- Bad, alpha makes the first start slower.'],
  ];
  for (const [name, body] of places) {
    it(`fails in the section ${name}`, () => {
      assertWording(check(withSection(name, body)), 'the options are equivalent');
    });
  }

  it('passes a legitimate scoped statement', () => {
    const r = check(outcome('Both options gave the same result on Q1.'));
    assert.equal(r.code, 0);
  });

  it('exempts a data row of the questions table', () => {
    assert.equal(check(withSection('Questions asked and results', TABLE_HEAD + ROW)).code, 0);
  });

  it('does not exempt the same row in the pros and cons section', () => {
    const body = [
      '| Question | Option | Result |', '| --- | --- | --- |',
      '| Q1 | alpha | The options are equivalent on this question |',
      '', '### alpha', '- Good, it keeps the queue small.', '',
      '### beta', '- Rejected because: it is slower.', '',
      '### gamma', '- Rejected because: it is larger.',
    ].join('\n');
    assertWording(check(withSection('Pros and cons of the options', body)), 'the options are equivalent on this question');
  });

  it('does not exempt a non-row line of the questions section', () => {
    const body = `${TABLE_HEAD}${ROW}\n\n${CLAIM}`;
    assertWording(check(withSection('Questions asked and results', body)), 'the options are equivalent');
  });
});

describe('the phrase list is data', () => {
  it('the real list holds the expected phrases', () => {
    const { phrases } = JSON.parse(fs.readFileSync(path.join(TOOLS_DIR, 'wording.json'), 'utf8'));
    assert.ok(Array.isArray(phrases) && phrases.length > 0);
    assert.ok(phrases.every((p) => typeof p === 'string' && p.length > 0));
    const lower = phrases.map((p) => p.toLowerCase());
    assert.ok(lower.includes('no difference decides'));
    assert.ok(lower.includes('not risks'));
  });

  it('a replaced list decides, not a hard-coded set', () => {
    const tool = toolWith('{ "phrases": ["zzfixture-phrase"] }');
    assertWording(check(outcome('This is zzfixture-phrase.'), tool), 'this is zzfixture-phrase');
    assert.equal(check(outcome(CLAIM), tool).code, 0);
  });

  it('an empty list lets the claim pass', () => {
    assert.equal(check(outcome(CLAIM), toolWith('{ "phrases": [] }')).code, 0);
  });

  const broken = [
    ['wording.json is missing', null],
    ['wording.json is not valid JSON', '{not json'],
    ['phrases is a string', '{"phrases":"equivalent"}'],
    ['the file is an array', '[]'],
  ];
  for (const [name, content] of broken) {
    it(`cannot judge when ${name}`, () => {
      const r = check(validRecord(), toolWith(content));
      assert.equal(r.code, 2);
      assert.equal(r.json.ok, false);
      assert.equal(typeof r.json.error, 'string');
      assert.ok(r.json.error.length > 0);
    });
  }
});
