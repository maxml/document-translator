// Kills the state machine at every step, runs recovery, and checks the properties. usage: node driver.mjs <database-url>
// Every hostile file is built here, by hand. The only malware-like bytes are the standard antivirus test string.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { check } from './invariants.mjs';
import { eicarBytes } from './scanner.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, 'cli.mjs');
const databaseUrl = process.argv[2];
const work = mkdtempSync(path.join(tmpdir(), 'dt-quarantine-'));

const pdf = (body = '') => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\n${body}trailer<</Root 1 0 R>>\n%%EOF\n`);
const files = {
  honest: pdf(),
  eicar: Buffer.concat([pdf('3 0 obj<</Length 68>>stream\n'), eicarBytes(), Buffer.from('\nendstream endobj\n')]),
  broken: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]), // a PNG header named like a PDF
};
for (const [k, v] of Object.entries(files)) writeFileSync(path.join(work, `${k}.pdf`), v);
const input = (k) => path.join(work, `${k}.pdf`);

const admin = new pg.Client({ connectionString: databaseUrl });
await admin.connect();

function run(root, args, env = {}) {
  const r = spawnSync(process.execPath, [cli, ...args], { env: { ...process.env, DATABASE_URL: databaseUrl, ROOT: root, ...env }, encoding: 'utf8', timeout: 60_000 });
  return { signal: r.signal, code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const snap = (root) => JSON.parse(run(root, ['snapshot']).out);

// scenario: { name, file, user, env, expect: { state, verdict, blocked }, between?: (root) => void, rerunEnv?, allowPending? }
const kills = [
  ['after-row-before-bytes', 'honest', 'abandoned', 'abandoned'],
  ['mid-bytes', 'honest', 'abandoned', 'abandoned'],
  ['after-bytes-before-rename', 'honest', 'abandoned', 'abandoned'],
  ['after-rename-before-state', 'honest', 'abandoned', 'abandoned'],
  ['after-quarantined', 'honest', 'released', 'ok'],
  ['after-inspecting-state', 'honest', 'released', 'ok'],
  ['after-inspected-before-release', 'honest', 'released', 'ok'],
  ['after-scan-before-verdict', 'eicar', 'rejected', 'reject_malware', true],
  ['after-verdict-before-delete', 'eicar', 'rejected', 'reject_malware', true],
  ['after-delete-before-state', 'eicar', 'rejected', 'reject_malware', true],
  ['mid-release', 'honest', 'released', 'ok'],
  ['after-copy-before-state', 'honest', 'released', 'ok'],
  ['after-released-before-quarantine-delete', 'honest', 'released', 'ok'],
].map(([point, file, state, verdict, blocked = false]) => ({ name: `kill ${point}`, file, user: 'alice', env: { KILL_AT: point }, killed: true, expect: { state, verdict, blocked } }));

const scenarios = [
  { name: 'no kill, honest pdf', file: 'honest', user: 'alice', expect: { state: 'released', verdict: 'ok', blocked: false } },
  { name: 'no kill, test string', file: 'eicar', user: 'mallory', expect: { state: 'rejected', verdict: 'reject_malware', blocked: true } },
  { name: 'no kill, broken file', file: 'broken', user: 'carol', expect: { state: 'rejected', verdict: 'reject_format', blocked: false } },
  ...kills,
  { name: 'scanner down, then back', file: 'honest', user: 'erin', env: { SCANNER: 'down' }, expect: { state: 'quarantined', verdict: null, blocked: false }, allowPending: true, afterwards: { state: 'released', verdict: 'ok' } },
  {
    name: 'kill after inspection, bytes changed while down', file: 'honest', user: 'frank', env: { KILL_AT: 'after-inspected-before-release' }, killed: true,
    between: (root, id) => appendFileSync(path.join(root, 'quarantine', id), 'tampered'),
    expect: { state: 'rejected', verdict: 'reject_integrity', blocked: false },
  },
  {
    name: 'kill after inspection, bytes changed, recovery killed after the verdict', file: 'honest', user: 'gina', env: { KILL_AT: 'after-inspected-before-release' }, killed: true,
    between: (root, id) => appendFileSync(path.join(root, 'quarantine', id), 'tampered'), recoverKilledAt: 'after-integrity-verdict-before-delete',
    expect: { state: 'rejected', verdict: 'reject_integrity', blocked: false },
  },
  { // the first row cannot be advanced (its bytes path is a directory); the honest upload queued behind it must still be recovered
    name: 'one upload recovery cannot advance, another behind it', file: 'honest', user: 'hank', env: { KILL_AT: 'after-quarantined' }, killed: true, allowPending: true,
    between: (root, id) => {
      rmSync(path.join(root, 'quarantine', id));
      mkdirSync(path.join(root, 'quarantine', id));
      run(root, ['put', input('honest'), 'ida'], { KILL_AT: 'after-quarantined' });
    },
    recoverFails: true, behind: 'released', expect: { state: 'inspecting', verdict: null, blocked: false },
  },
];

const fmt = (s, key = 'uploads') => {
  const u = s[key][0];
  return u ? `${u.state}/${u.verdict ?? '-'}` : 'no row';
};
const files2 = (s) => `quarantine ${s.quarantine.length} released ${s.released.length}`;
let failures = 0;
const lines = [];

for (const sc of scenarios) {
  await admin.query('TRUNCATE audit, uploads, users');
  const root = mkdtempSync(path.join(work, 'vol-'));
  mkdirSync(path.join(root, 'quarantine'));
  mkdirSync(path.join(root, 'released'));
  const first = run(root, ['put', input(sc.file), sc.user], sc.env);
  let killedOk = sc.killed ? first.signal === 'SIGKILL' : first.signal === null && first.code === 0;
  let before = snap(root);
  if (sc.between) sc.between(root, before.uploads[0].id);
  if (sc.recoverKilledAt) { // the recovery itself is killed at this step; the state to recover from is what that leaves
    killedOk &&= run(root, ['recover'], { KILL_AT: sc.recoverKilledAt }).signal === 'SIGKILL';
    before = snap(root);
  }
  const bad = check(before, 'any');
  const rec = run(root, ['recover'], sc.env?.SCANNER ? { SCANNER: sc.env.SCANNER } : {});
  const after = snap(root);
  bad.push(...check(after, 'recovered', { allowPending: sc.allowPending }));
  const blockedNow = after.users.find((u) => u.name === sc.user)?.blocked ?? false;
  const u = after.uploads[0];
  const matches = u && u.state === sc.expect.state && (u.verdict ?? null) === sc.expect.verdict && blockedNow === sc.expect.blocked;
  let tail = `after recovery ${fmt(after)}, ${files2(after)}, sender blocked ${blockedNow ? 'yes' : 'no'}`;
  let afterwardsOk = true;
  if (sc.afterwards) {
    const again = run(root, ['recover']);
    const later = snap(root);
    bad.push(...check(later, 'recovered'));
    const a = later.uploads[0];
    afterwardsOk = Boolean(a) && a.state === sc.afterwards.state && a.verdict === sc.afterwards.verdict && again.code === 0;
    tail += ` | scanner back, recovery again ${fmt(later)}, ${files2(later)}`;
  }
  if (sc.behind && after.uploads[1]?.state !== sc.behind) bad.push(`the upload behind the stuck one is ${after.uploads[1]?.state}, not ${sc.behind}`);
  const ok = killedOk && (rec.code !== 0) === Boolean(sc.recoverFails) && matches && afterwardsOk && bad.length === 0;
  if (!ok) failures++;
  const how = sc.killed ? `process ${first.signal ?? 'exit ' + first.code}` : `exit ${first.code}`;
  lines.push(`${sc.name} | ${how} | before recovery ${fmt(before)}, ${files2(before)} | ${tail} | ${ok ? 'invariants hold' : 'FAILED: ' + [!killedOk && 'unexpected process end', !matches && 'unexpected end state', !afterwardsOk && 'did not finish after the scanner came back', ...bad].filter(Boolean).join('; ')}`);
}

// A blocked sender is refused before any byte is accepted.
await admin.query('TRUNCATE audit, uploads, users');
const rootB = mkdtempSync(path.join(work, 'vol-'));
mkdirSync(path.join(rootB, 'quarantine'));
mkdirSync(path.join(rootB, 'released'));
run(rootB, ['put', input('eicar'), 'mallory']);
const refused = JSON.parse(run(rootB, ['put', input('honest'), 'mallory']).out).result;
const sB = snap(rootB);
const refusedOk = refused === 'refused_account_blocked' && sB.uploads.length === 1;
if (!refusedOk) failures++;
lines.push(`blocked sender uploads again | no kill | answer ${refused}, rows ${sB.uploads.length}, ${files2(sB)} | ${refusedOk ? 'invariants hold' : 'FAILED'}`);

console.log(lines.join('\n'));
console.log(`${scenarios.length + 1} scenarios, ${kills.length + scenarios.filter((s) => s.recoverKilledAt).length} kill points, failures ${failures}`);
await admin.end();
rmSync(work, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
