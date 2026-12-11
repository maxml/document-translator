import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeRecords, maxInFlight, repeatStats, sameStringSet, extraInputs, timeoutObservation, formatIdentity,
} from '../helpers/report-identity.mjs';

const start = (id, t, src, extra = {}) => ({ event: 'start', id, pid: 100, t, argv: ['python', '/h/translator.py'], env_names: ['PATH', 'LT_URL'], stdin_bytes: src.length, src, ...extra });
const end = (id, t, out = 'o') => ({ event: 'end', id, t, out });
const tick = (id, t) => ({ event: 'tick', id, t });

test('mergeRecords joins start, tick and end by id', () => {
  const m = mergeRecords([start('a', 1, 'x'), tick('a', 2), end('a', 3, 'y'), start('b', 2, 'z'), tick('b', 4)]);
  assert.equal(m.length, 2);
  assert.deepEqual([m[0].start, m[0].end, m[0].out, m[0].lastTick], [1, 3, 'y', 2]);
  assert.deepEqual([m[1].end, m[1].out, m[1].lastTick], [null, null, 4]);
  assert.equal(m[0].src, 'x');
});

test('maxInFlight counts overlapping calls and not touching ones', () => {
  const m = mergeRecords([start('a', 0, 'a'), end('a', 2), start('b', 1, 'b'), end('b', 3), start('c', 2, 'c'), end('c', 4), start('d', 4, 'd'), end('d', 5)]);
  assert.equal(maxInFlight(m), 2);
});

test('a call without an end counts as in flight until the last event', () => {
  const m = mergeRecords([start('a', 0, 'a'), start('b', 1, 'b'), end('b', 2), start('c', 3, 'c'), end('c', 4)]);
  assert.equal(maxInFlight(m), 2);
});

test('repeatStats counts strings asked for more than once', () => {
  const m = mergeRecords([start('a', 0, 's1'), start('b', 0, 's1'), start('c', 0, 's1'), start('d', 0, 's2'), start('e', 0, 's3'), start('f', 0, 's3')]);
  assert.deepEqual(repeatStats(m), { requests: 6, distinct: 3, repeatedStrings: 2, maxRepeat: 3 });
});

test('sameStringSet compares the sets of strings of two runs', () => {
  const a = mergeRecords([start('a', 0, 's1'), start('b', 0, 's2'), start('c', 0, 's2')]);
  const b = mergeRecords([start('a', 0, 's2'), start('b', 0, 's1')]);
  const c = mergeRecords([start('a', 0, 's2')]);
  assert.equal(sameStringSet(a, b).same, true);
  const d = sameStringSet(a, c);
  assert.equal(d.same, false);
  assert.deepEqual(d.onlyInFirst, ['s1']);
});

test('extraInputs lists argument vectors and environment names beyond the baseline', () => {
  const m = mergeRecords([start('a', 0, 's', { env_names: ['PATH', 'LT_URL', 'ODD_VAR'] }), start('b', 0, 't')]);
  const e = extraInputs(m, ['PATH', 'LT_URL']);
  assert.deepEqual(e.argvs, [['python', '/h/translator.py']]);
  assert.deepEqual(e.extraEnv, ['ODD_VAR']);
  assert.deepEqual(e.stdinOnlyText, true);
});

test('extraInputs does not count the names the probe itself sets', () => {
  const m = mergeRecords([start('a', 0, 's', { env_names: ['PATH', 'PROBE_TRANSLATOR_LOG', 'PROBE_SLEEP_SECONDS', 'ODD_VAR'] })]);
  assert.deepEqual(extraInputs(m, ['PATH']).extraEnv, ['ODD_VAR']);
});

test('timeoutObservation reads the timeout from the last tick of each attempt', () => {
  const m = mergeRecords([
    start('a', 0, 's'), tick('a', 30), tick('a', 60),
    start('b', 62, 's'), tick('b', 122),
    start('c', 128, 's'), tick('c', 188),
    start('d', 0, 'other'), end('d', 1, 'ok'),
  ]);
  const t = timeoutObservation(m, 'other-not-present');
  assert.equal(t.attempts, 0);
  const o = timeoutObservation(m, 's');
  assert.equal(o.attempts, 3);
  assert.equal(o.timeoutSeconds, 60);
  assert.equal(o.answered, 0);
});

test('formatIdentity prints the rows and is ASCII only', () => {
  const m = mergeRecords([start('a', 0, 's1'), end('a', 2), start('b', 1, 's1'), end('b', 3)]);
  const s = formatIdentity({ label: 'run1', records: m, baselineEnv: ['PATH'] });
  assert.match(s, /^max_in_flight=2$/m);
  assert.match(s, /^strings_requested_more_than_once=1$/m);
  assert.match(s, /^extra_environment_names=LT_URL$/m);
  assert.match(s, /^stdin=text only$/m);
  assert.match(s, /^[\x00-\x7f]*$/);
});
