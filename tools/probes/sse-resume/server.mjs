// A minimal progress server for the probe: one job, an event log, a status resource and an event stream.
// It is the probe's own stand-in; the product has no event stream (the page asks GET /jobs/:id).
//
// Environment:
//   JOB_MS            how long the job runs, in milliseconds (events are spread evenly over it)
//   EVENTS            number of events in the log, the last one is the terminal one (default 30)
//   LOG_FILE          when set, the log is a JSON lines file that survives a restart of this process and the
//                     producer carries on after the last row; when unset the log is in memory only
//   RESUME            "honor" (default) or "ignore": ignore is the mutation, the stream starts from the first
//                     event whatever Last-Event-ID the client sent
//   DROP_STREAM       comma separated counts: the n-th stream connection is destroyed after that many events
//   DROP_STATUS       the first this many status requests have their connection destroyed before any answer
import http from 'node:http';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const EVENTS = Number(process.env.EVENTS ?? 30);
const JOB_MS = Number(process.env.JOB_MS ?? 3000);
const LOG_FILE = process.env.LOG_FILE || '';
const RESUME = process.env.RESUME ?? 'honor';
const DROP_STREAM = (process.env.DROP_STREAM ?? '').split(',').filter(Boolean).map(Number);
let dropStatus = Number(process.env.DROP_STATUS ?? 0);

const log = [];
if (LOG_FILE && existsSync(LOG_FILE)) {
  for (const line of readFileSync(LOG_FILE, 'utf8').split('\n')) {
    if (line) log.push(JSON.parse(line));
  }
}
const waiting = new Set();

function append() {
  const seq = log.length + 1;
  const row = { seq, state: seq === EVENTS ? 'succeeded' : 'running', progress: Math.round((seq / EVENTS) * 100), at: Date.now() };
  log.push(row);
  if (LOG_FILE) appendFileSync(LOG_FILE, `${JSON.stringify(row)}\n`);
  for (const wake of [...waiting]) wake();
}

const step = JOB_MS / EVENTS;
const producer = setInterval(() => {
  if (log.length >= EVENTS) {
    clearInterval(producer);
    return;
  }
  append();
}, step);

const terminal = () => log.length > 0 && log[log.length - 1].state === 'succeeded';
let streams = 0;

const server = http.createServer((req, res) => {
  if (req.url === '/jobs/1' && req.method === 'GET') {
    if (dropStatus > 0) {
      dropStatus -= 1;
      req.socket.destroy();
      return;
    }
    const last = log[log.length - 1];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(last ? { state: last.state, progress: last.progress, finishedAt: terminal() ? last.at : null } : { state: 'queued', progress: 0, finishedAt: null }));
    return;
  }
  if (req.url === '/jobs/1/events' && req.method === 'GET') {
    streams += 1;
    const dropAfter = DROP_STREAM[streams - 1] ?? Infinity;
    const header = req.headers['last-event-id'];
    let next = RESUME === 'ignore' || header === undefined ? 1 : Number(header) + 1;
    let sent = 0;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const pump = () => {
      while (next <= log.length) {
        const row = log[next - 1];
        res.write(`id: ${row.seq}\ndata: ${JSON.stringify(row)}\n\n`);
        next += 1;
        sent += 1;
        if (sent >= dropAfter) {
          waiting.delete(pump);
          req.socket.destroy();
          return;
        }
        if (row.state === 'succeeded') {
          waiting.delete(pump);
          res.end();
          return;
        }
      }
    };
    waiting.add(pump);
    req.on('close', () => waiting.delete(pump));
    pump();
    return;
  }
  res.writeHead(404).end();
});

server.listen(0, '127.0.0.1', () => {
  process.stdout.write(`listening ${server.address().port}\n`);
});
