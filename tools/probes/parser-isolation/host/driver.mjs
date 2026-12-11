// Runs the probes against the running service and prints the rows. usage: node driver.mjs <container-id>
// Exit code 1 when a row is not what the record claims.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProc, reap, isLive } from '../src/proc.mjs';

const cid = process.argv[2];
const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

const inService = (...args) => execFileSync('docker', ['exec', cid, ...args], { encoding: 'utf8', timeout: 120_000 });
const sup = (req) => {
  const reply = JSON.parse(inService('node', '/app/client.mjs', JSON.stringify(req)));
  if (reply.error) throw new Error(reply.error);
  return reply;
};
const run = (child, deadlineMs) => {
  const { pid } = sup({ op: 'start', child, deadlineMs });
  return sup({ op: 'wait', pid });
};
const row = (kind, name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${kind} ${name} | ${ok ? 'as claimed' : 'NOT AS CLAIMED'} | ${detail}`);
};

// Four contained rows: each child reports what it really observed inside the service.
for (const [child, name] of [['net', 'network'], ['write', 'root-write'], ['forkbomb', 'fork-bomb']]) {
  const r = run(child);
  const out = r.stdout ? JSON.parse(r.stdout) : { contained: false, detail: `no output, exit ${r.exitCode} signal ${r.signal}` };
  row('CONTAINED', name, out.contained === true, out.detail);
}
const oomBefore = Number(/oom_kill (\d+)/.exec(inService('cat', '/sys/fs/cgroup/memory.events'))?.[1] ?? NaN);
const mem = run('memory');
const oomAfter = Number(/oom_kill (\d+)/.exec(inService('cat', '/sys/fs/cgroup/memory.events'))?.[1] ?? NaN);
row('CONTAINED', 'memory-overrun', mem.signal === 'SIGKILL' && oomAfter > oomBefore, `child ended by signal ${mem.signal}, kernel oom_kill count ${oomBefore} -> ${oomAfter}`);

// Wall-clock deadline: reported on its own line, it is not one of the four contained rows.
const dl = run('sleeper', 1500);
row('DEADLINE', 'wall-clock', dl.timedOut === true && dl.signal === 'SIGKILL', `run with a 1500 ms deadline ended by signal ${dl.signal}, timedOut ${dl.timedOut}`);

// Reap, row 1: the caller dies, the child survives, the restarted worker reaps it by pid and start time.
const tmp = mkdtempSync(path.join(tmpdir(), 'dt-reap-'));
const recordFile = path.join(tmp, 'record.json');
const worker = spawn(process.execPath, [path.join(here, 'worker.mjs'), cid, recordFile], { stdio: 'ignore' });
const workerRecord = { pid: worker.pid, startTime: null };
for (let i = 0; i < 300 && !existsSync(recordFile); i++) await sleep(100);
if (!existsSync(recordFile)) throw new Error('the worker did not store a record');
workerRecord.startTime = readProc(worker.pid).startTime;
const record = JSON.parse(readFileSync(recordFile, 'utf8'));
const workerVerdict = reap(workerRecord); // the host side uses the same rule on the caller itself
for (let i = 0; i < 50 && isLive(readProc(worker.pid)); i++) await sleep(100);
const childSurvives = sup({ op: 'alive', ...record }).alive;
const first = sup({ op: 'reap', ...record }).result;
for (let i = 0; i < 50 && sup({ op: 'alive', ...record }).alive; i++) await sleep(100);
const childAfter = sup({ op: 'alive', ...record }).alive;
row('REAP', 'recorded-child', workerVerdict === 'killed' && childSurvives && first === 'killed' && !childAfter,
  `caller killed (${workerVerdict}); run alive after the caller died: ${childSurvives}; reap of pid ${record.pid} start ${record.startTime}: ${first}; run alive after reap: ${childAfter}`);

// Reap, row 2: a live process holds the recorded pid but started at another time. The record keeps the start
// time of the run that is gone, the pid is the one the unrelated process holds (staged: the kernel hands out
// pids upward and wraps only at the pid limit of 4194304, so waiting for a natural reuse is not practical).
const decoy = sup({ op: 'start', child: 'sleeper', deadlineMs: 600_000 });
const stale = { pid: decoy.pid, startTime: record.startTime };
const second = sup({ op: 'reap', ...stale }).result;
const decoyAlive = sup({ op: 'alive', ...decoy }).alive;
row('REAP', 'reused-pid', second === 'left-alone' && decoyAlive,
  `record pid ${stale.pid} start ${stale.startTime}, live process with that pid started at ${decoy.startTime}: ${second}; that process alive afterwards: ${decoyAlive}`);

// cleanup of the decoy: by its own pid and start time
sup({ op: 'reap', ...decoy });
rmSync(tmp, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
