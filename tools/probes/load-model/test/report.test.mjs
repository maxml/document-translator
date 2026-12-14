import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResult, check, table } from '../src/report.mjs';

const row = (o) => ({ model: 'x', maxVUs: 5, requests: 1000, median_ms: 3, p95_ms: 5, max_ms: 3000, dropped_iterations: 0, failed_requests: 0, ...o });
const good = { closed: row({ p95_ms: 1.2 }), open: row({ p95_ms: 2000 }), openSmall: row({ p95_ms: 40, dropped_iterations: 140 }) };

test('parseResult reads the RESULT line among other output', () => {
  const r = parseResult('some log\nRESULT {"model":"open","p95_ms":2000}\nmore log');
  assert.equal(r.model, 'open');
  assert.equal(r.p95_ms, 2000);
});

test('parseResult fails loudly when the k6 run printed no RESULT line', () => {
  assert.throws(() => parseResult('k6 crashed\n'), /no RESULT line/);
});

test('the claim holds when the closed model hides the stall and the open model shows it', () => {
  assert.deepEqual(check(good), []);
});

test('the claim fails when the open model does not show the stall', () => {
  assert.notDeepEqual(check({ ...good, open: row({ p95_ms: 3, max_ms: 20 }) }), []);
});

test('the claim fails when the closed model shows the stall', () => {
  assert.notDeepEqual(check({ ...good, closed: row({ p95_ms: 2500 }) }), []);
});

test('dropped iterations are reported and a run that hides them fails the claim', () => {
  assert.notDeepEqual(check({ ...good, open: row({ p95_ms: 2000, dropped_iterations: 300 }) }), []);
  assert.notDeepEqual(check({ ...good, openSmall: row({ dropped_iterations: 0 }) }), []);
  assert.match(table([{ ...good.openSmall, label: 'open, too few virtual users' }]), /dropped iterations/);
  assert.match(table([{ ...good.openSmall, label: 'open, too few virtual users' }]), /140/);
});
