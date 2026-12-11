import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStat, readProc, reap, isLive } from '../src/proc.mjs';

// field 22 is the start time; the command name (field 2) may hold spaces and brackets
const stat = (comm, state, start) => `123 (${comm}) ${state} 1 123 123 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 1 0 ${start} 1000 100 18446744073709551615`;

test('the start time is field 22 even when the command name holds ") (" and spaces', () => {
  assert.deepEqual(parseStat(stat('we ird) (name', 'S', '8058251')), { state: 'S', startTime: '8058251' });
});

test('readProc returns null when the process does not exist', () => {
  const missing = () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); };
  assert.equal(readProc(99, missing), null);
});

test('a zombie is not live', () => {
  assert.equal(isLive({ state: 'Z', startTime: '1' }), false);
  assert.equal(isLive({ state: 'S', startTime: '1' }), true);
  assert.equal(isLive(null), false);
});

const table = (entries) => (pid) => entries[pid] ?? null;

test('reap kills the process whose pid and start time both match', () => {
  const killed = [];
  const result = reap({ pid: 50, startTime: '777' }, { readProc: table({ 50: { state: 'S', startTime: '777' } }), kill: (p) => killed.push(p) });
  assert.equal(result, 'killed');
  assert.deepEqual(killed, [50]);
});

test('reap leaves alone a live process that reuses the pid with another start time', () => {
  const killed = [];
  const result = reap({ pid: 50, startTime: '777' }, { readProc: table({ 50: { state: 'S', startTime: '900' } }), kill: (p) => killed.push(p) });
  assert.equal(result, 'left-alone');
  assert.deepEqual(killed, [], 'nothing may be killed');
});

test('reap reports gone for a missing pid and for a zombie, and kills nothing', () => {
  const killed = [];
  const kill = (p) => killed.push(p);
  assert.equal(reap({ pid: 50, startTime: '777' }, { readProc: table({}), kill }), 'gone');
  assert.equal(reap({ pid: 50, startTime: '777' }, { readProc: table({ 50: { state: 'Z', startTime: '777' } }), kill }), 'gone');
  assert.deepEqual(killed, []);
});

test('reap accepts the start time as a number', () => {
  const killed = [];
  reap({ pid: 50, startTime: 777 }, { readProc: table({ 50: { state: 'S', startTime: '777' } }), kill: (p) => killed.push(p) });
  assert.deepEqual(killed, [50]);
});
