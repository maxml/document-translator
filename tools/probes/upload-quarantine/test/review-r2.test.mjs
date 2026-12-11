// Review round 2: the fixes for F1 and F2 pinned at the state machine, not at one driver scenario.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Machine } from '../src/machine.mjs';
import { check } from '../src/invariants.mjs';
import { Killed, rowStore } from './row-store.mjs';

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const killAt = (point) => async (p) => {
  if (p === point) throw new Killed(p);
};

function setup() {
  const db = rowStore();
  const root = mkdtempSync(path.join(tmpdir(), 'dt013-r2-'));
  const input = path.join(root, 'in.pdf');
  writeFileSync(input, pdf);
  return { db, root, input, done: () => rmSync(root, { recursive: true, force: true }) };
}

async function putKilledAt({ db, root, input }, point, user = 'alice') {
  await assert.rejects(new Machine({ db, root, hook: killAt(point) }).put(input, user), Killed);
  return db.uploads.at(-1).id;
}

// F2: any row that throws, in any position, must not keep the rows after it from being recovered, and the
// failure must still be surfaced. Three stuck rows of different kinds, honest uploads between and after them.
test('recovery advances every row it can, whatever row throws before it, and still reports the failure', async () => {
  const t = setup();
  try {
    const stuckInspect = await putKilledAt(t, 'after-quarantined', 'a'); // bytes path becomes a directory: inspection throws
    rmSync(path.join(t.root, 'quarantine', stuckInspect));
    mkdirSync(path.join(t.root, 'quarantine', stuckInspect));
    const honest1 = await putKilledAt(t, 'after-quarantined', 'b');
    const stuckRelease = await putKilledAt(t, 'after-inspected-before-release', 'c'); // bytes gone after inspection: release throws
    rmSync(path.join(t.root, 'quarantine', stuckRelease));
    const honest2 = await putKilledAt(t, 'after-inspecting-state', 'd');
    await assert.rejects(new Machine({ db: t.db, root: t.root }).recover());
    const state = (id) => t.db.uploads.find((u) => u.id === id).state;
    assert.equal(state(honest1), 'released', 'the honest upload between two stuck rows');
    assert.equal(state(honest2), 'released', 'the honest upload after both stuck rows');
  } finally {
    t.done();
  }
});

// F1, second integrity path: the released copy is changed after it was renamed and before the state change.
// The reject_integrity verdict must be on the row before any byte is deleted, and the next recovery removes the bytes.
test('released bytes that differ: a kill between the verdict and the delete leaves a rejected row, the next recovery sweeps', async () => {
  const t = setup();
  try {
    const id = await putKilledAt(t, 'after-copy-before-state');
    appendFileSync(path.join(t.root, 'released', id), 'tampered');
    // Recovery catches a row's error and goes on to the sweep, so an exception is not a process kill here: the
    // state is read inside the hook, at the instant a SIGKILL would land.
    let atKill = null;
    const hook = async (p) => {
      if (p !== 'after-integrity-verdict-before-delete') return;
      const u = t.db.uploads.find((x) => x.id === id);
      atKill = { row: `${u.state}/${u.verdict}`, bytes: existsSync(path.join(t.root, 'released', id)) };
      throw new Killed(p);
    };
    await assert.rejects(new Machine({ db: t.db, root: t.root, hook }).recover(), Killed);
    assert.ok(atKill, 'the second integrity path never reached its kill point');
    assert.equal(atKill.row, 'rejected/reject_integrity', 'the verdict is on the row while the bytes still exist');
    assert.ok(atKill.bytes, 'the bytes were deleted before the kill point, so the kill point tests nothing');
    await new Machine({ db: t.db, root: t.root }).recover();
    assert.deepEqual([...readdirSync(path.join(t.root, 'quarantine')), ...readdirSync(path.join(t.root, 'released'))], []);
    const snapshot = await new Machine({ db: t.db, root: t.root }).snapshot();
    assert.deepEqual(check(snapshot, 'recovered'), []);
  } finally {
    t.done();
  }
});
