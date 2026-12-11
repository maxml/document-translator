import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/invariants.mjs';
import { inspect, eicarBytes, formatOk } from '../src/scanner.mjs';

const ID = '11111111-1111-1111-1111-111111111111';
const snap = (o = {}) => ({ uploads: [], users: [{ name: 'u', blocked: false }], quarantine: [], released: [], releasedHashes: {}, ...o });
const up = (o) => ({ id: ID, user: 'u', state: 'released', verdict: 'ok', sha256: 'aa', ...o });

test('a clean released upload passes both phases', () => {
  const s = snap({ uploads: [up()], released: [ID], releasedHashes: { [ID]: 'aa' } });
  assert.deepEqual(check(s, 'any'), []);
  assert.deepEqual(check(s, 'recovered'), []);
});

test('a file with no row is reported at every instant, also for part and tmp files', () => {
  assert.match(check(snap({ quarantine: [ID] }), 'any')[0], /no row/);
  assert.match(check(snap({ quarantine: [`${ID}.part`] }), 'any')[0], /no row/);
  assert.match(check(snap({ released: [`${ID}.tmp`] }), 'any')[0], /no row/);
});

test('a rejected row without a stored verdict is reported', () => {
  assert.match(check(snap({ uploads: [up({ state: 'rejected', verdict: null })] }), 'any').join(), /rejected without a stored verdict/);
});

test('bytes deleted before the verdict is stored are reported', () => {
  assert.match(check(snap({ uploads: [up({ state: 'inspecting', verdict: null })] }), 'any').join(), /bytes are gone/);
});

test('a malicious verdict without a rejection, or without a block, is reported after recovery', () => {
  const stuck = snap({ uploads: [up({ state: 'inspected', verdict: 'reject_malware' })] });
  assert.deepEqual(check(stuck, 'any'), []); // a pending rejection is legal before recovery
  assert.match(check(stuck, 'recovered').join(), /malicious verdict without a rejection/);
  const notBlocked = snap({ uploads: [up({ state: 'rejected', verdict: 'reject_malware' })] });
  assert.match(check(notBlocked, 'recovered').join(), /not blocked/);
  const blocked = snap({ uploads: [up({ state: 'rejected', verdict: 'reject_malware' })], users: [{ name: 'u', blocked: true }] });
  assert.deepEqual(check(blocked, 'recovered'), []);
});

test('a released upload whose bytes differ from the inspected hash is reported', () => {
  const s = snap({ uploads: [up()], released: [ID], releasedHashes: { [ID]: 'bb' } });
  assert.match(check(s, 'recovered').join(), /differ from the inspected hash/);
});

test('bytes left behind by a rejected or abandoned upload are reported', () => {
  assert.match(check(snap({ uploads: [up({ state: 'rejected', verdict: 'reject_format' })], quarantine: [ID] }), 'recovered').join(), /bytes remain/);
  assert.match(check(snap({ uploads: [up({ state: 'abandoned', verdict: 'abandoned' })], quarantine: [`${ID}.part`] }), 'recovered').join(), /bytes remain|leftover/);
});

test('a non-terminal row after recovery is reported unless the scenario allows waiting', () => {
  const s = snap({ uploads: [up({ state: 'quarantined', verdict: null })], quarantine: [ID] });
  assert.match(check(s, 'recovered').join(), /not terminal/);
  assert.deepEqual(check(s, 'recovered', { allowPending: true }), []);
});

test('the stand-in scanner: test string is malicious, honest pdf is ok, broken file is a format reject, outage is a retry', () => {
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  assert.equal(inspect(pdf).verdict, 'ok');
  assert.equal(inspect(Buffer.concat([pdf, eicarBytes()])).verdict, 'reject_malware');
  assert.equal(inspect(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0])).verdict, 'reject_format');
  assert.equal(inspect(pdf, { down: true }).verdict, 'retry');
  assert.equal(formatOk(Buffer.from('# a markdown file\n')), true);
});
