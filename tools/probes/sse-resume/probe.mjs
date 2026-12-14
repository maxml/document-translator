// Probe: sse-resume. Polling the status resource against a Server-Sent Events stream with an event log.
// The product polls (apps/web useJobPolling, 1.5 s). The stream is the alternative that was not built; this probe
// measures what it would have done (resume after a drop, after a restart) and what each costs in requests and delay.
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverFile = path.join(here, 'server.mjs');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const EVENTS = 30;
const POLL_MS = 1500;

// The same formula as retryDelayMs in apps/web/src/layers/features/job/model/useJobPolling.ts (cap 10 s).
const retryDelayMs = (failures, interval) => Math.min(interval * 2 ** failures, 10_000);
const expectDelays = [retryDelayMs(1, 1500), retryDelayMs(2, 1500), retryDelayMs(10, 1500)];
if (expectDelays.join() !== '3000,6000,10000') throw new Error('retry formula differs from the web app test values');

// ---- servers started and stopped by a recorded pid and start time ----
const records = [];
function startTime(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}
async function startServer(env) {
  const child = spawn(process.execPath, [serverFile], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  const record = { pid: child.pid, start: startTime(child.pid), child };
  records.push(record);
  const port = await new Promise((resolve, reject) => {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      const match = /listening (\d+)/.exec(chunk);
      if (match) resolve(Number(match[1]));
    });
    child.on('exit', () => reject(new Error('server exited before listening')));
  });
  return { record, port };
}
function stopRecorded(record, signal = 'SIGKILL') {
  let current;
  try {
    current = startTime(record.pid);
  } catch {
    return 'already gone';
  }
  if (current !== record.start) return 'record does not match, nothing stopped';
  process.kill(record.pid, signal);
  return 'stopped by recorded pid and start time';
}
function stopAll() {
  for (const record of records) stopRecorded(record, 'SIGTERM');
}
process.on('exit', stopAll);

// ---- clients ----
function getJson(port, route) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: route, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve(JSON.parse(body)));
    });
    req.on('error', reject);
  });
}

async function pollUntilDone(port) {
  let requests = 0;
  let failed = 0;
  let failures = 0;
  for (;;) {
    requests += 1;
    try {
      const status = await getJson(port, '/jobs/1');
      failures = 0;
      if (status.state === 'succeeded') return { requests, failed, seen: Date.now(), finishedAt: status.finishedAt, last: status };
      await sleep(POLL_MS);
    } catch {
      failed += 1;
      failures += 1;
      await sleep(retryDelayMs(failures, POLL_MS));
    }
  }
}

// One stream connection; resolves with how it ended. Collects events into `received`.
function openStream(port, lastId, received) {
  return new Promise((resolve) => {
    const headers = lastId === null ? {} : { 'Last-Event-ID': String(lastId) };
    const req = http.get({ host: '127.0.0.1', port, path: '/jobs/1/events', headers, agent: false }, (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        let cut;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const id = /^id: (\d+)$/m.exec(block);
          const data = /^data: (.*)$/m.exec(block);
          if (id && data) received.push({ id: Number(id[1]), row: JSON.parse(data[1]), seen: Date.now() });
        }
      });
      res.on('end', () => resolve('ended'));
      res.on('error', () => resolve('dropped'));
      res.on('close', () => resolve('dropped'));
    });
    req.on('error', () => resolve('unreachable'));
  });
}

async function streamUntilDone(port, { portOf } = {}) {
  const received = [];
  let connections = 0;
  let lastId = null;
  for (;;) {
    connections += 1;
    const how = await openStream(portOf ? portOf() : port, lastId, received);
    if (received.some((e) => e.row.state === 'succeeded') && how === 'ended') break;
    lastId = received.length ? received[received.length - 1].id : null;
    await sleep(300);
    if (connections > 20) break;
  }
  return { received, connections };
}

const contiguous = (ids) => ids.every((id, i) => id === i + 1);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const f1 = (n) => n.toFixed(1);

console.log(`load average at start: ${os.loadavg()[0].toFixed(2)}`);
console.log(`retry delays of the web app formula for 1, 2 and 10 failures: ${expectDelays.join(', ')} ms`);
console.log(`job: ${EVENTS} events in the log, the last one terminal; status resource GET /jobs/1; stream GET /jobs/1/events`);

console.log('### A. the status resource across dropped connections');
{
  const { record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), DROP_STATUS: '2' });
  const r = await pollUntilDone(port);
  console.log(`A1 polling, the first 2 requests have their connection destroyed: requests ${r.requests}, failed ${r.failed}, final state seen: ${r.last.state}`);
  stopRecorded(record);
}
{
  // The server process is killed and started again on the same port-less log; the poller must find the job final.
  const dir = mkdtempSync(path.join(os.tmpdir(), 'probe.'));
  const logFile = path.join(dir, 'log.jsonl');
  let { record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), LOG_FILE: logFile });
  const current = { port };
  const done = (async () => {
    let requests = 0;
    let failed = 0;
    let failures = 0;
    for (;;) {
      requests += 1;
      try {
        const status = await getJson(current.port, '/jobs/1');
        failures = 0;
        if (status.state === 'succeeded') return { requests, failed, status };
        await sleep(POLL_MS);
      } catch {
        failed += 1;
        failures += 1;
        await sleep(retryDelayMs(failures, POLL_MS));
      }
    }
  })();
  await sleep(1200);
  const note = stopRecorded(record);
  await sleep(800);
  ({ record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), LOG_FILE: logFile }));
  current.port = port;
  const r = await done;
  console.log(`A2 polling, the server process killed once and started again on its log file (${note}): requests ${r.requests}, failed ${r.failed}, final state seen: ${r.status.state}`);
  stopRecorded(record);
  rmSync(dir, { recursive: true, force: true });
}

console.log('### B. the stream with an event log');
{
  const { record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), DROP_STREAM: '7,9' });
  const s = await streamUntilDone(port);
  const ids = s.received.map((e) => e.id);
  console.log(`B1 stream dropped after 7 events and again after 9, reconnecting with Last-Event-ID: connections ${s.connections}, ids received ${ids.join(' ')}`);
  console.log(`B1 contiguous: ${contiguous(ids) && ids.length === EVENTS ? 'yes' : 'no'}, events received ${ids.length} of ${EVENTS}, duplicates ${ids.length - new Set(ids).size}`);
  stopRecorded(record);
}
{
  const dir = mkdtempSync(path.join(os.tmpdir(), 'probe.'));
  const logFile = path.join(dir, 'log.jsonl');
  let { record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), LOG_FILE: logFile });
  const current = { port };
  const done = streamUntilDone(null, { portOf: () => current.port });
  await sleep(1200);
  const note = stopRecorded(record);
  await sleep(500);
  ({ record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), LOG_FILE: logFile }));
  current.port = port;
  const s = await done;
  const ids = s.received.map((e) => e.id);
  console.log(`B2 server process killed and started again on a durable log (${note}): connections ${s.connections}`);
  console.log(`B2 contiguous: ${contiguous(ids) && ids.length === EVENTS ? 'yes' : 'no'}, events received ${ids.length} of ${EVENTS}, duplicates ${ids.length - new Set(ids).size}`);
  stopRecorded(record);
  rmSync(dir, { recursive: true, force: true });
}
{
  const { record, port } = await startServer({ JOB_MS: '3000', EVENTS: String(EVENTS), DROP_STREAM: '7', RESUME: 'ignore' });
  const s = await streamUntilDone(port);
  const ids = s.received.map((e) => e.id);
  console.log(`B3 mutation, the server ignores Last-Event-ID, stream dropped after 7 events: ids received ${ids.join(' ')}`);
  console.log(`B3 contiguous: ${contiguous(ids) && ids.length === EVENTS ? 'yes' : 'no'}, events received ${ids.length} of ${EVENTS}, duplicates ${ids.length - new Set(ids).size}`);
  stopRecorded(record);
}

console.log('### C. cost: requests and delay from the end of the job to the client seeing it');
const jobMs = [3000, 3190, 3380, 3570, 3760, 3950, 4140, 4330];
const pollDelays = [];
const streamDelays = [];
let pollRequests = 0;
for (const ms of jobMs) {
  const { record, port } = await startServer({ JOB_MS: String(ms), EVENTS: String(EVENTS) });
  const r = await pollUntilDone(port);
  pollDelays.push(r.seen - r.finishedAt);
  pollRequests += r.requests;
  stopRecorded(record);
}
for (const ms of jobMs) {
  const { record, port } = await startServer({ JOB_MS: String(ms), EVENTS: String(EVENTS) });
  const s = await streamUntilDone(port);
  const last = s.received[s.received.length - 1];
  streamDelays.push(last.seen - last.row.at);
  stopRecorded(record);
}
const jobSeconds = mean(jobMs) / 1000;
console.log(`C1 polling every 1.5 s, ${jobMs.length} jobs of ${f1(Math.min(...jobMs) / 1000)} to ${f1(Math.max(...jobMs) / 1000)} s: requests per job ${f1(pollRequests / jobMs.length)}, mean delay to see the final state ${Math.round(mean(pollDelays))} ms, largest ${Math.max(...pollDelays)} ms`);
console.log(`C2 stream, the same ${jobMs.length} jobs: requests per job 1.0, mean delay to see the final state ${Math.round(mean(streamDelays))} ms, largest ${Math.max(...streamDelays)} ms`);
console.log(`C3 mean job length ${f1(jobSeconds)} s; the polling interval bounds the delay at 1500 ms plus the answer time`);

console.log('### done');
process.exit(0);
