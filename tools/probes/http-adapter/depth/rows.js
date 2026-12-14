'use strict';
// The depth run: Fastify against Express under NestJS, rows in the order of record 0001. One line per row, with the
// load average read at the moment of the row. Rows that need a package that is not installed say so.
const { fork } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ADAPTERS = ['fastify', 'express'];
const log = (line) => process.stdout.write(`${line}\n`);
const load = () => fs.readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const startTimeOf = (pid) => {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
};
let nextPort = 18700 + (process.pid % 200);

class App {
  constructor(adapter, flags = []) {
    this.adapter = adapter;
    this.port = (nextPort += 1);
    this.child = fork(path.join(__dirname, 'app.js'), [adapter, String(this.port), ...flags], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    this.errorText = '';
    this.child.stderr.on('data', (chunk) => {
      this.errorText += chunk.toString('utf8');
    });
    this.pid = this.child.pid;
    this.start = startTimeOf(this.pid);
    this.exited = null;
    this.startedAt = Date.now();
    this.ready = new Promise((resolve) => {
      this.child.on('message', (message) => {
        if (message.type === 'ready') resolve({ ok: true });
        if (message.type === 'start-failed') resolve({ ok: false, message: message.message });
      });
      this.child.on('exit', (code) => {
        this.exited = { code, at: Date.now() };
        resolve({ ok: false, message: `exited with ${code}` });
      });
    });
  }

  async stop() {
    if (this.exited) return;
    let matches = false;
    try {
      matches = startTimeOf(this.pid) === this.start;
    } catch {
      return;
    }
    if (!matches) throw new Error(`pid ${this.pid} does not match the recorded start time; not killing`);
    this.child.kill('SIGKILL');
    await new Promise((resolve) => this.child.once('exit', resolve));
  }
}

function request(port, { method = 'GET', path: target = '/', headers = {}, body }) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', () => resolve({ status: 'error', text: '' }));
    });
    req.on('error', (error) => resolve({ status: 'error', text: error.code || error.message }));
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const json = (port, target, body) =>
  request(port, { method: 'POST', path: target, headers: { 'content-type': 'application/json' }, body });
const stats = async (port) => JSON.parse((await request(port, { path: '/stats' })).text);

async function withApp(adapter, flags, work) {
  const app = new App(adapter, flags);
  const ready = await app.ready;
  try {
    if (!ready.ok) return work(null, ready);
    return await work(app, ready);
  } finally {
    await app.stop();
  }
}

async function shutdownRows() {
  for (const adapter of ADAPTERS) {
    for (const variant of ['hooks', 'force', 'before']) {
      await withApp(adapter, [`shutdown=${variant}`], async (app) => {
        const stream = http.get({ host: '127.0.0.1', port: app.port, path: '/stream', agent: false }, (res) => res.resume());
        stream.on('error', () => undefined);
        const inFlight = request(app.port, { path: '/slow5' });
        await sleep(500);
        const sent = Date.now();
        app.child.kill('SIGTERM');
        const result = await Promise.race([
          new Promise((resolve) => app.child.once('exit', (code) => resolve({ exit: code }))),
          sleep(15000).then(() => ({ exit: 'none' })),
        ]);
        const answer = await Promise.race([inFlight, sleep(1000).then(() => ({ status: 'pending' }))]);
        const seconds = ((Date.now() - sent) / 1000).toFixed(2);
        log(`shutdown adapter=${adapter} variant=${variant} load=${load()} open_stream=yes request_in_flight_seconds=5 exit=${result.exit === 'none' ? 'did-not-exit-in-15s' : 'exited'} seconds_to_exit=${result.exit === 'none' ? 'over-15' : seconds} in_flight_status=${answer.status}`);
        stream.destroy();
      });
    }
  }
}

async function behaviourRows() {
  for (const adapter of ADAPTERS) {
    await withApp(adapter, [], async (app) => {
      const p = app.port;
      const t = `adapter=${adapter} load=${load()}`;
      const good = await json(p, '/valid', JSON.stringify({ name: 'x' }));
      log(`response-schema ${t} status=${good.status} body=${good.text.replace(/"/g, "'")}`);
      const missing = await json(p, '/valid', '{}');
      log(`body-schema-missing-field ${t} status=${missing.status}`);
      const coerced = await json(p, '/valid', JSON.stringify({ name: 5 }));
      log(`body-schema-coercion ${t} status=${coerced.status} body=${coerced.text.replace(/"/g, "'").slice(0, 80)}`);
      const cases = [
        ['xml-content-type', { method: 'POST', path: '/echo', headers: { 'content-type': 'application/xml' }, body: '<a/>' }],
        ['empty-json-body', { method: 'POST', path: '/echo', headers: { 'content-type': 'application/json' } }],
        ['proto-keys', { method: 'POST', path: '/echo', headers: { 'content-type': 'application/json' }, body: '{"__proto__":{"admin":true}}' }],
        ['malformed-json', { method: 'POST', path: '/echo', headers: { 'content-type': 'application/json' }, body: '{bad' }],
        ['bad-percent-encoding', { path: '/query?x=%E0%A4%A' }],
        ['trailing-slash', { path: '/small/' }],
        ['other-letter-case', { path: '/SMALL' }],
        ['octet-stream-body', { method: 'POST', path: '/octet', headers: { 'content-type': 'application/octet-stream' }, body: 'abc' }],
      ];
      for (const [label, spec] of cases) {
        const result = await request(p, spec);
        const shown = label === 'malformed-json' ? ` message=${(/"message":"([^"]*)"/.exec(result.text) || [, 'none'])[1].slice(0, 60).replace(/ /g, '_')}` : '';
        log(`malformed-input ${t} case=${label} status=${result.status}${shown}`);
      }
      const small = await request(p, { path: '/small' });
      log(`throttler-guard ${t} status=${small.status}`);
    });
    const swagger = new App(adapter, ['swagger=yes']);
    const swaggerReady = await swagger.ready;
    if (!swaggerReady.ok) {
      const text = swagger.errorText.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ');
      const missing = /(@[a-z-]+\/[a-z-]+)/.exec(text);
      log(`openapi-interface adapter=${adapter} load=${load()} start=failed exit_code=${swagger.exited ? swagger.exited.code : 'none'} missing_package=${missing ? missing[1] : 'none'}`);
      await swagger.stop();
    } else {
      await swagger.stop();
    }
    await withApp(adapter, ['swagger=yes'], async (app, ready) => {
      if (app === null) return;
      const docs = await request(app.port, { path: '/docs' });
      log(`openapi-interface adapter=${adapter} load=${load()} start=ok docs_status=${docs.status}`);
    });
  }
}

async function sharedRows() {
  for (const adapter of ADAPTERS) {
    await withApp(adapter, [], async (app) => {
      const p = app.port;
      const t = `adapter=${adapter} load=${load()}`;
      // Resume: ask for the events after id 5 of a stream that ends at 10.
      const ids = await new Promise((resolve) => {
        const got = [];
        http.get({ host: '127.0.0.1', port: p, path: '/stream?until=10', headers: { 'last-event-id': '5' }, agent: false }, (res) => {
          res.setEncoding('utf8');
          res.on('data', (text) => got.push(...[...text.matchAll(/^id: (\d+)$/gm)].map((m) => m[1])));
          res.on('end', () => resolve(got));
        });
      });
      log(`last-event-id ${t} ids=${ids.join(',')}`);
      // Disconnect detection.
      const one = http.get({ host: '127.0.0.1', port: p, path: '/stream', agent: false }, (res) => res.resume());
      one.on('error', () => undefined);
      await sleep(300);
      const open = (await stats(p)).open;
      one.destroy();
      await sleep(500);
      const after = await stats(p);
      log(`disconnect-detection ${t} open_before=${open} open_after=${after.open} closed=${after.closed}`);
      // 200 concurrent stream clients.
      const before = await stats(p);
      const clients = Array.from({ length: 200 }, () => {
        const req = http.get({ host: '127.0.0.1', port: p, path: '/stream', agent: false }, (res) => res.resume());
        req.on('error', () => undefined);
        return req;
      });
      await sleep(1500);
      const during = await stats(p);
      clients.forEach((client) => client.destroy());
      await sleep(1500);
      const end = await stats(p);
      log(`concurrent-streams ${t} clients=200 open_during=${during.open} open_after=${end.open} fds_before=${before.fds} fds_during=${during.fds} fds_after=${end.fds}`);
      // Backpressure and descriptor release on a 200 MiB download that the client stops reading.
      const idle = await stats(p);
      const stalled = http.get({ host: '127.0.0.1', port: p, path: '/big', agent: false }, (res) => {
        res.once('data', () => res.pause());
      });
      stalled.on('error', () => undefined);
      await sleep(2000);
      const held = await stats(p);
      stalled.destroy();
      await sleep(1500);
      const released = await stats(p);
      log(`download-backpressure ${t} file_mib=200 generated_while_stalled_mib=${(held.generated / 1048576).toFixed(1)} rss_growth_mib=${((held.rss - idle.rss) / 1048576).toFixed(0)} fds_idle=${idle.fds} fds_stalled=${held.fds} fds_after_abort=${released.fds}`);
    });
  }
}

async function loadRows() {
  const small = (port, n, concurrency) =>
    runLoad(n, concurrency, () => request2(port, { path: '/small' }));
  const post = (port, n, concurrency) =>
    runLoad(n, concurrency, () => request2(port, { method: 'POST', path: '/valid', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x' }) }));
  const form = Buffer.concat([
    Buffer.from('--b\r\nContent-Disposition: form-data; name="file"; filename="f.bin"\r\nContent-Type: application/octet-stream\r\n\r\n'),
    Buffer.alloc(5 * 1024 * 1024, 97),
    Buffer.from('\r\n--b--\r\n'),
  ]);
  const upload = (port, n, concurrency) =>
    runLoad(n, concurrency, () => request2(port, { method: 'POST', path: '/upload', headers: { 'content-type': 'multipart/form-data; boundary=b' }, body: form }));
  const apps = {};
  for (const adapter of ADAPTERS) {
    apps[adapter] = new App(adapter);
    await apps[adapter].ready;
  }
  try {
    for (let round = 1; round <= 3; round += 1) {
      for (const [label, fn, n, c] of [['small-get', small, 10000, 32], ['validated-post', post, 5000, 32], ['multipart-5mib', upload, 100, 4]]) {
        const line = [];
        for (const adapter of round % 2 ? ADAPTERS : [...ADAPTERS].reverse()) {
          const result = await fn(apps[adapter].port, n, c);
          line.push(`${adapter}_requests_per_second=${result.rate}`);
        }
        log(`load round=${round} load_average=${load()} case=${label} requests=${n} concurrency=${c} ${line.sort().join(' ')}`);
      }
    }
  } finally {
    for (const adapter of ADAPTERS) await apps[adapter].stop();
  }
}

const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
function request2(port, { method = 'GET', path: target = '/', headers = {}, body }) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: { ...headers, ...(body ? { 'content-length': Buffer.byteLength(body) } : {}) }, agent }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => resolve('error'));
    if (body !== undefined) req.write(body);
    req.end();
  });
}
async function runLoad(n, concurrency, one) {
  let started = 0;
  let bad = 0;
  const t0 = process.hrtime.bigint();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (started < n) {
        started += 1;
        const status = await one();
        if (status !== 200 && status !== 201) bad += 1;
      }
    }),
  );
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  if (bad > 0) return { rate: `${Math.round(n / seconds)}(with-${bad}-non-2xx)` };
  return { rate: String(Math.round(n / seconds)) };
}

async function main() {
  log(`depth run: node ${process.version}, load average at start ${load()}, adapters ${ADAPTERS.join(' and ')}`);
  await shutdownRows();
  await behaviourRows();
  await sharedRows();
  await loadRows();
  log('done');
  process.exit(0);
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});
