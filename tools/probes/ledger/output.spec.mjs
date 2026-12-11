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

function only(prefix) {
  const found = lines.filter((l) => l.startsWith(prefix));
  assert.equal(found.length, 1, `expected one line starting with ${prefix}`);
  return found[0];
}

function parsedAfterColon(prefix) {
  const line = only(prefix);
  const at = line.indexOf(': ');
  assert.ok(at >= 0, `no ": " in the line starting with ${prefix}`);
  return JSON.parse(line.slice(at + 2));
}

const calls = [
  ['C1 ', 1, []],
  ['C2 ', 2, [0]],
  ['C3 ', 1, [0]],
  ['C4 ', 1, []],
];

describe('ledger probe output', () => {
  it('the run ended without a failure line', () => {
    assert.ok(lines.includes('### result: every step exited 0'));
    assert.equal(lines.some((l) => l.startsWith('FAILED:')), false);
  });

  it('three refusals with SQLSTATE 42501', () => {
    assert.equal(Number(value(text, 'refusals')), 3);
    for (const verb of ['UPDATE', 'DELETE', 'TRUNCATE']) {
      assert.ok(only(`refused ${verb}:`).includes('42501'), `${verb} refusal lacks 42501`);
    }
  });

  it('the application role holds only SELECT and INSERT', () => {
    const privileges = JSON.parse(value(text, 'application role privileges on ledger'));
    assert.deepEqual(privileges, {
      SELECT: true,
      INSERT: true,
      UPDATE: false,
      DELETE: false,
      TRUNCATE: false,
      REFERENCES: false,
      TRIGGER: false,
    });
    assert.ok(value(text, 'owner UPDATE').startsWith('succeeded'));
  });

  it('the unique key rejects a repeat and allows the next attempt', () => {
    assert.equal(value(text, 'same call and event twice'), 'P2002');
    assert.equal(value(text, 'same call at the next attempt'), 'inserted');
  });

  for (const [prefix, externalCalls, open] of calls) {
    it(`${prefix.trim()} has ${externalCalls} external call(s) and the quoted open reservations`, () => {
      const parsed = parsedAfterColon(prefix);
      assert.equal(Number(parsed['external calls']), externalCalls);
      assert.deepEqual(parsed['open reservations'], open);
    });
  }

  it('J1 diverges and J2 keeps every line from two writers', () => {
    assert.equal(JSON.parse(value(text, 'J1 after the failed unit of work')).diverged, true);
    const j2 = JSON.parse(value(text, 'J2 two writers, 2000 lines each'));
    assert.equal(Number(j2.lines), 4000);
    assert.equal(Number(j2['parse errors']), 0);
  });
});
