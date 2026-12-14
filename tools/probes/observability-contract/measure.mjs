// Starts the minimal service of service.mjs and checks the contract of record 0015 against it:
//  1. one trace id on the HTTP request, on the queued job and on the log lines of the handler;
//  2. the metrics endpoint parses in the open text format;
//  3. the memory and the start time of the service, next to the memory and start time of the three services (a metrics
//     store, a dashboard and a log store) that a monitoring stack added to compose would bring.
// The service is started as a child of this script; its pid and start time are recorded and it is stopped only by that
// record. The containers are stopped by their recorded ids. DROP_TRACE_ON_QUEUE=1 is the mutation of the service.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const PORT = 4200;
const STACK = [
  { role: 'metrics store', image: 'prom/prometheus:v3.5.0', port: 9090, ready: '/-/ready' },
  { role: 'dashboard', image: 'grafana/grafana:12.1.0', port: 3000, ready: '/api/health' },
  { role: 'log store', image: 'grafana/loki:3.5.0', port: 3100, ready: '/ready' },
];
const load = () => loadavg()[0].toFixed(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const recorded = { pid: null, started: null, containers: [] };
let failures = 0;
const say = (line) => console.log(line);
const check = (ok, line) => {
  say(`${ok ? 'ok' : 'FAIL'}: ${line}`);
  if (!ok) failures += 1;
};

function startTimeOf(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

function stopRecorded() {
  if (recorded.pid !== null) {
    try {
      if (startTimeOf(recorded.pid) === recorded.started) process.kill(recorded.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  for (const id of recorded.containers) spawnSync('docker', ['rm', '-f', id], { stdio: 'ignore' });
  if (recorded.containers.length > 0) say(`containers removed by recorded id: ${recorded.containers.length}`);
}

// A strict reader of the open text format: families with HELP and TYPE, samples, and a final "# EOF".
function parseOpenMetrics(text) {
  const lines = text.split('\n');
  if (lines.at(-1) !== '') return { ok: false, reason: 'no final newline' };
  lines.pop();
  if (lines.at(-1) !== '# EOF') return { ok: false, reason: 'no # EOF line' };
  lines.pop();
  const types = new Map();
  let samples = 0;
  for (const line of lines) {
    let match;
    if ((match = /^# TYPE ([a-zA-Z_:][a-zA-Z0-9_:]*) (counter|gauge|histogram|summary|unknown)$/.exec(line))) {
      types.set(match[1], match[2]);
    } else if (/^# HELP [a-zA-Z_:][a-zA-Z0-9_:]* .+$/.test(line)) {
      continue;
    } else if (/^[a-zA-Z_:][a-zA-Z0-9_:]*(\{([a-zA-Z_][a-zA-Z0-9_]*="[^"\\\n]*"(,[a-zA-Z_][a-zA-Z0-9_]*="[^"\\\n]*")*)?\})? -?\d+(\.\d+)?$/.test(line)) {
      samples += 1;
    } else {
      return { ok: false, reason: `line not in the format: ${line}` };
    }
  }
  return { ok: true, families: types.size, samples };
}

async function waitFor(url, headers = {}) {
  for (let i = 0; i < 600; i += 1) {
    try {
      const response = await fetch(url, { headers });
      if (response.status === 200) return response;
    } catch {
      // not up yet
    }
    await sleep(100);
  }
  throw new Error(`no answer from ${url}`);
}

async function service() {
  const mutated = process.env.DROP_TRACE_ON_QUEUE === '1';
  say(`service${mutated ? ' (mutation: the trace id is not stored on the queued job)' : ''}:`);
  const t0 = process.hrtime.bigint();
  const child = spawn(process.execPath, [path.join(here, 'service.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  recorded.pid = child.pid;
  recorded.started = startTimeOf(child.pid);
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  await waitFor(`http://127.0.0.1:${PORT}/healthz/live`);
  const startMs = Number(process.hrtime.bigint() - t0) / 1e6;

  const post = await fetch(`http://127.0.0.1:${PORT}/jobs`, { method: 'POST', headers: { traceparent: `00-${TRACE}-00f067aa0ba902b7-01` } });
  const echoed = post.headers.get('x-trace-id');
  for (let i = 0; i < 100; i += 1) {
    const text = await (await fetch(`http://127.0.0.1:${PORT}/metrics`)).text();
    if (/^jobs_completed_total 1$/m.test(text)) break;
    await sleep(50);
  }
  const live = await fetch(`http://127.0.0.1:${PORT}/healthz/live`);
  const ready = await fetch(`http://127.0.0.1:${PORT}/healthz/ready`);
  const metricsResponse = await fetch(`http://127.0.0.1:${PORT}/metrics`);
  const metricsText = await metricsResponse.text();
  await sleep(100);

  const lines = output.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const withTrace = (msg) => lines.filter((line) => line.msg === msg && line.trace_id === TRACE).length;
  const handler = withTrace('job handler started') + withTrace('job handler finished');
  say(`  the HTTP request carried a traceparent header; the response header names the same trace id: ${echoed === TRACE ? 'yes' : 'no'}`);
  check(withTrace('request finished') >= 1, `trace id on the log line of the HTTP request: ${withTrace('request finished')} line`);
  check(withTrace('job queued') === 1, `trace id on the line written when the job was queued: ${withTrace('job queued')} line`);
  check(handler === 2, `trace id on the log lines of the handler: ${handler} of 2 lines`);
  say(`  log lines with this trace id in all: ${lines.filter((line) => line.trace_id === TRACE).length} of ${lines.length}`);

  const parsed = parseOpenMetrics(metricsText);
  check(metricsResponse.headers.get('content-type').startsWith('application/openmetrics-text') && parsed.ok,
    parsed.ok ? `metrics endpoint parses in the open text format: ${parsed.samples} samples in ${parsed.families} families, ends with # EOF` : `metrics endpoint does not parse: ${parsed.reason}`);
  check(live.status === 200 && ready.status === 200, `health endpoints answer: live ${live.status}, ready ${ready.status}`);

  const rss = Number(/VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))[1]) / 1024;
  say(`  service: start time ${startMs.toFixed(0)} ms to the first answer, resident memory ${rss.toFixed(1)} MiB, load average ${load()}`);
}

function docker(...args) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

async function stack() {
  say('monitoring stack added to compose (three containers, idle, nothing scraped):');
  let total = 0;
  let longest = 0;
  for (const part of STACK) {
    const pull = docker('pull', '-q', part.image);
    if (pull.status !== 0) throw new Error(`cannot pull the image of the ${part.role}`);
  }
  for (const part of STACK) {
    const t0 = process.hrtime.bigint();
    const run = docker('run', '-d', '-p', `127.0.0.1::${part.port}`, part.image);
    if (run.status !== 0) throw new Error(`cannot start the ${part.role}: ${run.stderr}`);
    const id = run.stdout.trim();
    recorded.containers.push(id);
    const mapped = docker('port', id, String(part.port)).stdout.trim().split('\n')[0];
    await waitFor(`http://${mapped}${part.ready}`);
    part.seconds = Number(process.hrtime.bigint() - t0) / 1e9;
    part.id = id;
  }
  await sleep(15000);
  for (const part of STACK) {
    const usage = docker('stats', '--no-stream', '--format', '{{.MemUsage}}', part.id).stdout.trim().split(' / ')[0];
    const mib = usage.endsWith('GiB') ? parseFloat(usage) * 1024 : usage.endsWith('KiB') ? parseFloat(usage) / 1024 : parseFloat(usage);
    total += mib;
    longest = Math.max(longest, part.seconds);
    say(`  ${part.role}: ${mib.toFixed(1)} MiB, ready ${part.seconds.toFixed(1)} seconds after the container was started`);
  }
  say(`  stack in all: ${total.toFixed(1)} MiB resident, the slowest is ready after ${longest.toFixed(1)} seconds, load average ${load()}`);
}

say(`probe observability-contract, node ${process.version}, load average ${load()} at start`);
try {
  await service();
  if (process.argv.includes('--with-stack')) await stack();
  else say('monitoring stack added to compose: not run (pass --with-stack; it needs Docker and three image pulls)');
} catch (error) {
  failures += 1;
  say(`FAILED: ${error.message}`);
} finally {
  stopRecorded();
}
say(`finished, ${failures === 0 ? 'every check passed' : `${failures} check failed`}`);
process.exit(failures === 0 ? 0 : 1);
