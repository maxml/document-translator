import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mergeRecords, pickTimeoutString } from '../helpers/report-identity.mjs';

const helper = fileURLToPath(new URL('../helpers/report-identity.mjs', import.meta.url));

// spec: array of [src, answered], one call each, in order.
function events(spec) {
  const out = [];
  spec.forEach(([src, answered], i) => {
    const id = `c${i}`;
    out.push({ event: 'start', id, t: i * 100, src, argv: [], env_names: [], stdin_bytes: 1 });
    if (answered) out.push({ event: 'end', id, t: i * 100 + 1, out: 'o' });
  });
  return out;
}

const pick = (spec) => pickTimeoutString(mergeRecords(events(spec)));
const many = (src, n, answered) => Array.from({ length: n }, () => [src, answered]);

test('an unanswered string wins over answered ones', () => {
  assert.equal(pick([...many('s1', 2, false), ...many('s2', 1, true)]), 's1');
});

test('fewest calls among unanswered strings', () => {
  assert.equal(pick([...many('b', 6, false), ...many('a', 3, false)]), 'a');
});

test('a string with a later answered call is not a candidate when another has none', () => {
  const spec = [['m', false], ['m', true], ...many('n', 4, false)];
  assert.equal(pick(spec), 'n');
});

test('when every string was answered, all strings are candidates', () => {
  assert.equal(pick([...many('y', 2, true), ...many('x', 1, true)]), 'x');
});

test('tie on call count: the string seen first wins', () => {
  assert.equal(pick([['first', false], ['second', false]]), 'first');
  assert.equal(pick([['second', false], ['first', false], ['first', false], ['second', false]]), 'second');
});

test('empty input returns undefined', () => {
  assert.equal(pickTimeoutString([]), undefined);
  assert.equal(pickTimeoutString(mergeRecords([])), undefined);
});

test('timeout command reports the string picked by the rule', () => {
  const lines = [];
  const add = (src, id, start) => {
    lines.push({ event: 'start', id, t: start, src, argv: [], env_names: [], stdin_bytes: 1 });
    lines.push({ event: 'tick', id, t: start + 30 });
    lines.push({ event: 'tick', id, t: start + 60 });
  };
  for (let i = 0; i < 6; i++) add('many', `m${i}`, i * 1000);
  for (let i = 0; i < 3; i++) add('few', `f${i}`, 10000 + i * 1000);
  const dir = mkdtempSync(join(tmpdir(), 'timeout-string-'));
  try {
    const file = join(dir, 'log.jsonl');
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const r = spawnSync(process.execPath, [helper, 'timeout', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = r.stdout.split('\n');
    assert.ok(out.includes('attempts=3'), r.stdout);
    assert.ok(out.includes('answered=0'), r.stdout);
    assert.ok(out.includes('timeout_seconds=60'), r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
