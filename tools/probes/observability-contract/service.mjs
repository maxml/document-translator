// A minimal service that carries the observability contract of record 0015, with no dependency:
//  - one trace id per request, read from the W3C traceparent header or made here, written on every log line,
//    stored on the queued job and written again by the handler;
//  - structured log lines, one JSON object per line on stdout;
//  - GET /healthz/live and GET /healthz/ready;
//  - GET /metrics in the open text format (OpenMetrics).
// DROP_TRACE_ON_QUEUE=1 is the mutation: the trace id is not stored on the job, so the handler cannot log it.
import { randomBytes } from 'node:crypto';
import http from 'node:http';

const port = Number(process.argv[2] ?? 4200);
const dropTrace = process.env.DROP_TRACE_ON_QUEUE === '1';
const queue = [];
const requests = new Map();
let completed = 0;
let queued = 0;

function log(level, msg, fields = {}) {
  process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), level, service: 'probe-service', msg, ...fields })}\n`);
}

function traceIdOf(request) {
  const match = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/.exec(request.headers.traceparent ?? '');
  return match ? match[1] : randomBytes(16).toString('hex');
}

function count(method, route, status) {
  const key = `${method}\t${route}\t${status}`;
  requests.set(key, (requests.get(key) ?? 0) + 1);
}

function metrics() {
  const lines = [
    '# HELP http_requests_total Requests answered, by method, route template and status.',
    '# TYPE http_requests_total counter',
  ];
  for (const [key, value] of [...requests].sort()) {
    const [method, route, status] = key.split('\t');
    lines.push(`http_requests_total{method="${method}",route="${route}",status="${status}"} ${value}`);
  }
  lines.push(
    '# HELP jobs_queued_total Jobs put on the queue.',
    '# TYPE jobs_queued_total counter',
    `jobs_queued_total ${queued}`,
    '# HELP jobs_completed_total Jobs the handler finished.',
    '# TYPE jobs_completed_total counter',
    `jobs_completed_total ${completed}`,
    '# HELP jobs_waiting Jobs on the queue now.',
    '# TYPE jobs_waiting gauge',
    `jobs_waiting ${queue.length}`,
    '# EOF',
    '',
  );
  return lines.join('\n');
}

function handle(job) {
  const fields = job.trace ? { trace_id: job.trace, job_id: job.id } : { job_id: job.id };
  log('info', 'job handler started', fields);
  log('info', 'job handler finished', fields);
  completed += 1;
}

setInterval(() => {
  const job = queue.shift();
  if (job) handle(job);
}, 20).unref();

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const trace = traceIdOf(request);
  const send = (route, status, type, body) => {
    count(request.method, route, status);
    response.writeHead(status, { 'content-type': type, 'x-trace-id': trace });
    response.end(body);
    log('info', 'request finished', { trace_id: trace, method: request.method, route, status });
  };
  if (request.method === 'GET' && url.pathname === '/healthz/live') return send('/healthz/live', 200, 'application/json', '{"status":"ok"}');
  if (request.method === 'GET' && url.pathname === '/healthz/ready') return send('/healthz/ready', 200, 'application/json', '{"status":"ok","checks":{"queue":"ok"}}');
  if (request.method === 'GET' && url.pathname === '/metrics') return send('/metrics', 200, 'application/openmetrics-text; version=1.0.0; charset=utf-8', metrics());
  if (request.method === 'POST' && url.pathname === '/jobs') {
    const id = randomBytes(4).toString('hex');
    queue.push({ id, trace: dropTrace ? null : trace });
    queued += 1;
    log('info', 'job queued', { trace_id: trace, job_id: id });
    return send('/jobs', 202, 'application/json', JSON.stringify({ id }));
  }
  return send('unmatched', 404, 'application/json', '{"error":"not_found"}');
});

server.listen(port, '127.0.0.1', () => log('info', 'listening', { port }));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
