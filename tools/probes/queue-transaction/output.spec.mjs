import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('./output/run-output.txt', import.meta.url), 'utf8');
const lines = text.split('\n');

function value(source, key) {
  const prefix = `${key}: `;
  const line = source.split('\n').find((l) => l.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing row: ${key}`);
  }
  return line.slice(prefix.length).trimEnd();
}

const states = [
  ['T1 send and reserve, then roll back', { jobs: {}, ledger: [] }],
  ['T2 same, commit', { jobs: { created: 1 }, ledger: ['reserved@0'] }],
  ['T3 settle and complete, then roll back', { jobs: { active: 1 }, ledger: ['reserved@0'] }],
  ['T4 same, commit', { jobs: { completed: 1 }, ledger: ['reserved@0', 'settled@0'] }],
];

describe('queue-transaction probe output', () => {
  it('the run ended without a failure line', () => {
    assert.ok(lines.includes('### result: every step exited 0'));
    assert.equal(lines.some((l) => l.startsWith('FAILED:')), false);
  });

  for (const [key, expected] of states) {
    it(`${key} leaves the quoted state`, () => {
      assert.deepEqual(JSON.parse(value(text, key)), expected);
    });
  }

  it('T5 default options time out and a longer timeout commits', () => {
    assert.equal(value(text, 'T5 default options, 7 s transaction'), 'failed P2028');
    assert.equal(value(text, 'T5 timeout 15000 ms, 7 s transaction'), 'committed');
  });

  it('T6 duplicate insert fails and leaves the jobs unchanged', () => {
    assert.equal(value(text, 'T6 error code'), 'P2002');
    const jobs = JSON.parse(value(text, 'T6 jobs before and after'));
    assert.notEqual(jobs.before, undefined);
    assert.deepEqual(jobs.before, jobs.after);
  });

  it('the permission ladder first passes at rung 4 and the role cannot create', () => {
    assert.ok(value(text, 'first rung where every operation is ok').startsWith('4 '));
    assert.ok(value(text, 'rung 3 (plus insert and update on tables)').includes('fail=denied('));
    assert.equal(value(text, 'application role CREATE on schema pgboss'), 'false');
  });

  it('two deliveries and one completion', () => {
    assert.equal(Number(value(text, 'deliveries')), 2);
    assert.equal(Number(value(text, 'completions')), 1);
  });

  it('the source reading names the completion function', () => {
    assert.equal(value(text, 'attempt form adds a retry_count filter'), 'yes');
    assert.equal(value(text, 'bare id form filters on the active state only'), 'yes');
    assert.ok(text.includes('function completeJobsUpdate'));
    assert.ok(text.includes('source file: node_modules/pg-boss/dist/plans.js'));
  });
});
