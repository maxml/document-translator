// Review round 1: properties the committed probe does not exercise.
// The state machine is driven against a small in-memory row store that implements exactly the SQL the machine sends,
// with BEGIN/COMMIT/ROLLBACK. A "kill" is an exception thrown at a chosen write; the machine object is then dropped
// and a fresh one runs recovery, as a restarted process would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Machine } from '../src/machine.mjs';
import { check } from '../src/invariants.mjs';

class Killed extends Error {}

function rowStore() {
  let users = new Map();
  let uploads = [];
  let saved = null;
  const store = {
    crashWhen: null, // (sql, params) => boolean; throws Killed once, then disarms
    audit: [],
    get uploads() {
      return uploads;
    },
    async query(sql, params = []) {
      if (store.crashWhen && store.crashWhen(sql, params)) {
        store.crashWhen = null;
        throw new Killed(`killed at: ${sql}`);
      }
      const s = sql.replace(/\s+/g, ' ').trim();
      if (s === 'BEGIN') {
        saved = { users: new Map([...users].map(([k, v]) => [k, { ...v }])), uploads: uploads.map((u) => ({ ...u })) };
        return { rows: [] };
      }
      if (s === 'COMMIT') {
        saved = null;
        return { rows: [] };
      }
      if (s === 'ROLLBACK') {
        if (saved) ({ users, uploads } = saved);
        saved = null;
        return { rows: [] };
      }
      if (s.startsWith('INSERT INTO users(name)')) {
        if (!users.has(params[0])) users.set(params[0], { name: params[0], blocked: false });
        return { rows: [] };
      }
      if (s.startsWith('SELECT blocked FROM users')) return { rows: [{ blocked: users.get(params[0]).blocked }] };
      if (s.startsWith('INSERT INTO uploads(')) {
        uploads.push({ id: params[0], user_name: params[1], state: params[2], policy_version: params[3], sha256: null, verdict: null, rule: null });
        return { rows: [] };
      }
      if (s.startsWith('INSERT INTO audit')) {
        store.audit.push(params);
        return { rows: [] };
      }
      if (s.startsWith('UPDATE uploads SET state=$2')) {
        const u = uploads.find((x) => x.id === params[0]);
        u.state = params[1];
        const keys = [...s.matchAll(/(\w+)=\$(\d+)/g)].filter(([, , n]) => Number(n) >= 3);
        for (const [, k, n] of keys) u[k] = params[Number(n) - 1];
        return { rows: [] };
      }
      if (s.startsWith('UPDATE users SET blocked=true')) {
        users.get(params[0]).blocked = true;
        return { rows: [] };
      }
      if (s.startsWith('SELECT state, user_name, sha256, verdict FROM uploads WHERE id=$1')) {
        const u = uploads.find((x) => x.id === params[0]);
        return { rows: [{ state: u.state, user_name: u.user_name, sha256: u.sha256, verdict: u.verdict }] };
      }
      if (s.startsWith("SELECT id, state FROM uploads WHERE state NOT IN ('released','rejected','abandoned')")) {
        return { rows: uploads.filter((u) => !['released', 'rejected', 'abandoned'].includes(u.state)).map(({ id, state }) => ({ id, state })) };
      }
      if (s === 'SELECT id, state FROM uploads') return { rows: uploads.map(({ id, state }) => ({ id, state })) };
      if (s.startsWith('SELECT id, user_name AS "user"')) {
        return { rows: uploads.map((u) => ({ id: u.id, user: u.user_name, state: u.state, verdict: u.verdict, rule: u.rule, sha256: u.sha256 })) };
      }
      if (s.startsWith('SELECT name, blocked FROM users')) return { rows: [...users.values()].map(({ name, blocked }) => ({ name, blocked })) };
      throw new Error(`row store does not know: ${s}`);
    },
  };
  return store;
}

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

// Puts an honest file and kills the process at the named step. Returns the upload id.
async function putKilledAt(db, root, input, point) {
  const hook = async (p) => {
    if (p === point) throw new Killed(p);
  };
  await assert.rejects(new Machine({ db, root, hook }).put(input, 'alice'), Killed);
  return db.uploads.at(-1).id;
}

// Builds the case: bytes changed while the process was down after inspection, then the recovery that rejects them
// is killed between the deletion of the bytes and the state change (the rejected write is where the kill lands).
async function integrityKilledBetweenDeleteAndState() {
  const db = rowStore();
  const root = mkdtempSync(path.join(tmpdir(), 'dt013-r1-'));
  const input = path.join(root, 'in.pdf');
  writeFileSync(input, pdf);
  const tampered = await putKilledAt(db, root, input, 'after-inspected-before-release');
  appendFileSync(path.join(root, 'quarantine', tampered), 'tampered');
  db.crashWhen = (sql, params) => sql.startsWith('UPDATE uploads') && params.includes('reject_integrity');
  await assert.rejects(new Machine({ db, root }).recover(), Killed);
  return { db, root, input, tampered };
}

test('control: the row store reproduces the committed probe row for bytes changed while down', async () => {
  const db = rowStore();
  const root = mkdtempSync(path.join(tmpdir(), 'dt013-r1-'));
  try {
    const input = path.join(root, 'in.pdf');
    writeFileSync(input, pdf);
    const honest = await new Machine({ db, root }).put(input, 'bob');
    assert.equal(honest.result, 'ok');
    const id = await putKilledAt(db, root, input, 'after-inspected-before-release');
    appendFileSync(path.join(root, 'quarantine', id), 'tampered');
    await new Machine({ db, root }).recover();
    const u = db.uploads.find((x) => x.id === id);
    assert.equal(`${u.state}/${u.verdict}`, 'rejected/reject_integrity');
    assert.deepEqual(readdirSync(path.join(root, 'quarantine')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a kill between deleting changed bytes and the rejected write still recovers to rejected/reject_integrity', async () => {
  const { db, root, tampered } = await integrityKilledBetweenDeleteAndState();
  try {
    let recoveryError = null;
    try {
      await new Machine({ db, root }).recover();
    } catch (e) {
      recoveryError = e;
    }
    const u = db.uploads.find((x) => x.id === tampered);
    assert.equal(recoveryError, null, `recovery after the kill threw: ${recoveryError?.message}; row left in state ${u.state}`);
    assert.equal(u.state, 'rejected');
    assert.equal(u.verdict, 'reject_integrity');
    assert.deepEqual(readdirSync(path.join(root, 'quarantine')), []);
    assert.deepEqual(readdirSync(path.join(root, 'released')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('one upload that recovery cannot advance does not stop recovery of the uploads after it', async () => {
  const { db, root, input } = await integrityKilledBetweenDeleteAndState();
  try {
    const waiting = await putKilledAt(db, root, input, 'after-quarantined');
    try {
      await new Machine({ db, root }).recover();
    } catch {
      // a failing row may be reported; the property is about the other rows
    }
    const w = db.uploads.find((x) => x.id === waiting);
    assert.equal(w.state, 'released', `an honest upload queued behind the stuck one stayed ${w.state}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the verdict is on the row before the bytes are deleted, on the integrity path too', async () => {
  const { db, root, tampered } = await integrityKilledBetweenDeleteAndState();
  try {
    const u = db.uploads.find((x) => x.id === tampered);
    const bytesLeft = readdirSync(path.join(root, 'quarantine')).length + readdirSync(path.join(root, 'released')).length;
    assert.ok(bytesLeft > 0 || u.verdict === 'reject_integrity', `bytes deleted while the row says ${u.state}/${u.verdict}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the probe checker reports a releasing row whose bytes are in neither volume', () => {
  const id = '22222222-2222-2222-2222-222222222222';
  const snapshot = { uploads: [{ id, user: 'u', state: 'releasing', verdict: 'ok', sha256: 'aa' }], users: [{ name: 'u', blocked: false }], quarantine: [], released: [], releasedHashes: {} };
  assert.notDeepEqual(check(snapshot, 'any'), [], 'a releasing row with no bytes anywhere passes the checker at every instant');
});
