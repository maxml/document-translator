// The quarantine state machine. Investigation code: it exists to be killed at every step and recovered.
//
// States:  receiving -> quarantined -> inspecting -> inspected -> releasing -> released
//                                                              -> rejected      (verdict is a rejection)
//          receiving -> abandoned                                                (recovery: the sender never finished)
// Volumes: <root>/quarantine/<id>   written by the receiver, read by the inspector, never served
//          <root>/released/<id>     written only by release, the only place the parser may read
// Order of writes on receive: the row first (state receiving), then the bytes under the row id, then the state change.
// Verdict: stored on the row, with the hash of the inspected bytes, BEFORE the bytes of a rejected file are deleted.
// Release: the copy is hashed and compared with the hash stored at inspection; a difference rejects the upload.
// Every state change writes an audit event in the same transaction; the audit rows are never deleted.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { inspect } from './scanner.mjs';

export const POLICY = '2026-12-10.1';
export const MAX_BYTES = 100 * 1024 * 1024;
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (name text PRIMARY KEY, blocked boolean NOT NULL DEFAULT false, blocked_reason text);
CREATE TABLE IF NOT EXISTS uploads (
  id uuid PRIMARY KEY, user_name text NOT NULL REFERENCES users(name), state text NOT NULL,
  sha256 text, size bigint, verdict text, rule text, policy_version text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS audit (seq bigserial PRIMARY KEY, upload_id uuid NOT NULL, event text NOT NULL, detail text, at timestamptz NOT NULL DEFAULT now());
`;

export class Machine {
  // hook(point) is called at every step boundary; the probe uses it to kill the process there.
  constructor({ db, root, hook = () => {}, scannerDown = false }) {
    this.db = db;
    this.q = path.join(root, 'quarantine');
    this.r = path.join(root, 'released');
    this.hook = hook;
    this.scannerDown = scannerDown;
    mkdirSync(this.q, { recursive: true });
    mkdirSync(this.r, { recursive: true });
  }

  // One transaction: the state change, the audit row and, when asked, the block of the sender.
  async setState(id, state, fields = {}, { blockUser } = {}) {
    const keys = Object.keys(fields);
    const sets = keys.map((k, i) => `${k}=$${i + 3}`).join(', ');
    await this.db.query('BEGIN');
    try {
      await this.db.query(`UPDATE uploads SET state=$2, updated_at=now()${sets ? ', ' + sets : ''} WHERE id=$1`, [id, state, ...keys.map((k) => fields[k])]);
      await this.db.query('INSERT INTO audit(upload_id, event, detail) VALUES ($1, $2, $3)', [id, `state:${state}`, JSON.stringify(fields)]);
      if (blockUser) {
        await this.db.query('UPDATE users SET blocked=true, blocked_reason=$2 WHERE name=$1', [blockUser, `upload ${id} confirmed malicious`]);
        await this.db.query('INSERT INTO audit(upload_id, event, detail) VALUES ($1, $2, $3)', [id, 'user_blocked', blockUser]);
      }
      await this.db.query('COMMIT');
    } catch (e) {
      await this.db.query('ROLLBACK');
      throw e;
    }
  }

  async put(file, user) {
    await this.db.query('INSERT INTO users(name) VALUES ($1) ON CONFLICT DO NOTHING', [user]);
    const { rows } = await this.db.query('SELECT blocked FROM users WHERE name=$1', [user]);
    if (rows[0].blocked) return { result: 'refused_account_blocked' };

    const id = randomUUID();
    await this.db.query('INSERT INTO uploads(id, user_name, state, policy_version) VALUES ($1, $2, $3, $4)', [id, user, 'receiving', POLICY]);
    await this.db.query('INSERT INTO audit(upload_id, event) VALUES ($1, $2)', [id, 'state:receiving']);
    await this.hook('after-row-before-bytes');

    const data = readFileSync(file);
    if (data.length > MAX_BYTES) {
      await this.setState(id, 'rejected', { verdict: 'reject_size', rule: 'size_over_limit', size: data.length });
      return { result: 'reject_size' };
    }
    const part = path.join(this.q, `${id}.part`);
    const fd = openSync(part, 'w');
    const half = Math.floor(data.length / 2);
    writeSync(fd, data, 0, half);
    await this.hook('mid-bytes');
    writeSync(fd, data, half, data.length - half);
    fsyncSync(fd);
    closeSync(fd);
    await this.hook('after-bytes-before-rename');
    renameSync(part, path.join(this.q, id));
    await this.hook('after-rename-before-state');
    await this.setState(id, 'quarantined', { size: data.length });
    await this.hook('after-quarantined');
    return { result: await this.drive(id) };
  }

  // The verdict is on the row first; only then are the bytes deleted. A kill in between leaves a rejected row with
  // bytes, which the recovery sweep removes, never a releasing row with no bytes.
  async rejectIntegrity(id, rule, files) {
    await this.setState(id, 'rejected', { verdict: 'reject_integrity', rule });
    await this.hook('after-integrity-verdict-before-delete');
    for (const f of files) rmSync(f, { force: true });
  }

  // Idempotent: advances an upload from wherever it stands, so recovery is the same call.
  async drive(id) {
    for (;;) {
      const { rows } = await this.db.query('SELECT state, user_name, sha256, verdict FROM uploads WHERE id=$1', [id]);
      const u = rows[0];
      const qpath = path.join(this.q, id);
      const rpath = path.join(this.r, id);
      switch (u.state) {
        case 'quarantined':
          await this.setState(id, 'inspecting');
          await this.hook('after-inspecting-state');
          break;
        case 'inspecting': {
          const bytes = readFileSync(qpath);
          const { verdict, rule } = inspect(bytes, { down: this.scannerDown });
          if (verdict === 'retry') {
            await this.setState(id, 'quarantined', { rule });
            return 'retry';
          }
          await this.hook('after-scan-before-verdict'); // the bytes must still be there: nothing is deleted before the verdict is on the row
          // verdict and the hash of the inspected bytes are stored together, in one write
          await this.setState(id, 'inspected', { verdict, rule, sha256: sha(bytes), policy_version: POLICY });
          await this.hook(verdict === 'ok' ? 'after-inspected-before-release' : 'after-verdict-before-delete');
          break;
        }
        case 'inspected':
          if (u.verdict === 'ok') {
            await this.setState(id, 'releasing');
            break;
          }
          rmSync(qpath, { force: true }); // the verdict is already on the row
          await this.hook('after-delete-before-state');
          await this.setState(id, 'rejected', {}, { blockUser: u.verdict === 'reject_malware' ? u.user_name : undefined });
          return u.verdict;
        case 'releasing': {
          if (!existsSync(rpath)) {
            if (!existsSync(qpath)) throw new Error(`${id}: releasing but no bytes anywhere`);
            copyFileSync(qpath, `${rpath}.tmp`);
            await this.hook('mid-release');
            if (sha(readFileSync(`${rpath}.tmp`)) !== u.sha256) {
              await this.rejectIntegrity(id, 'bytes_changed_after_inspection', [`${rpath}.tmp`, qpath]);
              return 'reject_integrity';
            }
            renameSync(`${rpath}.tmp`, rpath);
          }
          if (sha(readFileSync(rpath)) !== u.sha256) {
            await this.rejectIntegrity(id, 'released_bytes_differ', [rpath, qpath]);
            return 'reject_integrity';
          }
          await this.hook('after-copy-before-state');
          await this.setState(id, 'released');
          await this.hook('after-released-before-quarantine-delete');
          rmSync(qpath, { force: true });
          return 'ok';
        }
        default:
          return u.state;
      }
    }
  }

  async recover() {
    const out = [];
    const errors = [];
    const { rows } = await this.db.query("SELECT id, state FROM uploads WHERE state NOT IN ('released','rejected','abandoned') ORDER BY created_at");
    for (const { id, state } of rows) {
      try {
        if (state === 'receiving') {
          for (const f of [`${id}.part`, id]) rmSync(path.join(this.q, f), { force: true });
          await this.setState(id, 'abandoned', { verdict: 'abandoned', rule: 'crash_before_quarantine' }); // no penalty: the sender may upload again
          out.push('abandoned');
        } else {
          out.push(await this.drive(id));
        }
      } catch (e) {
        errors.push(e); // one stuck row never stops the rows after it; the first error is raised once every row was tried
      }
    }
    // files that are not the bytes of a live upload: the row decides, never the file name alone
    const { rows: all } = await this.db.query('SELECT id, state FROM uploads');
    const state = new Map(all.map((r) => [r.id, r.state]));
    for (const [dir, name] of [[this.q, 'quarantine'], [this.r, 'released']]) {
      for (const f of readdirSync(dir)) {
        const id = f.replace(/\.(part|tmp)$/, '');
        const st = state.get(id);
        const keep = st && !f.endsWith('.part') && !f.endsWith('.tmp') && ((name === 'released' && st === 'released') || (name === 'quarantine' && ['quarantined', 'inspecting', 'inspected', 'releasing'].includes(st)));
        if (!keep) {
          rmSync(path.join(dir, f), { force: true });
          out.push(`swept ${name}/${st ?? 'no-row'}`);
        }
      }
    }
    if (errors.length) throw errors[0];
    return out;
  }

  async snapshot() {
    const uploads = (await this.db.query('SELECT id, user_name AS "user", state, verdict, rule, sha256 FROM uploads ORDER BY created_at')).rows;
    const users = (await this.db.query('SELECT name, blocked FROM users ORDER BY name')).rows;
    const quarantine = readdirSync(this.q).sort();
    const released = readdirSync(this.r).sort();
    const releasedHashes = {};
    for (const f of released) if (!f.endsWith('.tmp')) releasedHashes[f] = sha(readFileSync(path.join(this.r, f)));
    return { uploads, users, quarantine, released, releasedHashes };
  }
}
