import test from 'node:test';
import assert from 'node:assert/strict';
import { eventsToRecords } from '../helpers/events-to-records.mjs';

const start = (id, t, src) => ({ event: 'start', id, pid: 1, t, argv: [], env_names: [], stdin_bytes: 0, src });

test('answered calls become src and out records in start order', () => {
  const r = eventsToRecords([start('a', 1, 'x'), start('b', 2, 'y'), { event: 'end', id: 'b', t: 3, out: 'Y' }, { event: 'end', id: 'a', t: 4, out: 'X' }]);
  assert.deepEqual(r.map((c) => [c.src, c.out]), [['x', 'X'], ['y', 'Y']]);
});

test('calls without an answer are left out', () => {
  const r = eventsToRecords([start('a', 1, 'x'), { event: 'tick', id: 'a', t: 2 }, start('b', 2, 'y'), { event: 'error', id: 'b', t: 3, message: 'm' }]);
  assert.deepEqual(r, []);
});
