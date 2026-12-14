'use strict';
// Drives the upload attacks against each adapter in each profile and prints one line per attack.
// A server child is stopped only by the pid and start time recorded when it was started.
const { fork } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const attacks = require('./attacks');

const ADAPTERS = ['fastify', 'express', 'node'];
const PROFILES = [
  { name: 'framework', adapters: ADAPTERS, attacks: ['declared', 'declared-close', 'chunked', 'slow-headers', 'slow-body', 'parallel', 'names'] },
  { name: 'enforced', adapters: ADAPTERS, attacks: ['declared', 'declared-close', 'chunked', 'slow-headers', 'slow-body', 'parallel', 'names'] },
  { name: 'no-declared', adapters: ADAPTERS, attacks: ['declared', 'declared-close', 'chunked'] },
  { name: 'no-counter', adapters: ADAPTERS, attacks: ['declared', 'declared-close', 'chunked'] },
  { name: 'no-timeouts', adapters: ADAPTERS, attacks: ['slow-headers', 'slow-body'] },
  { name: 'product', adapters: ['fastify'], attacks: ['declared', 'declared-close', 'chunked', 'slow-headers', 'slow-body', 'parallel', 'names'] },
];
const DECLARED_BYTES = 100 * 1000 * 1000;
const CHUNKED_BYTES = 256 * 1024 * 1024;
const PARALLEL = { clients: 8, bytes: 20 * 1024 * 1024 };
const NAMES = [
  ['plain', Buffer.from('report.pdf')],
  ['cyrillic-utf8', Buffer.from('документ.pdf', 'utf8')],
  ['NUL', Buffer.from('a\u0000b.pdf', 'latin1')],
  ['ESC', Buffer.from('a\u001bb.pdf', 'latin1')],
  ['BEL', Buffer.from('a\u0007b.pdf', 'latin1')],
  ['DEL', Buffer.from('a\u007fb.pdf', 'latin1')],
  ['CRLF', Buffer.from('a\r\nX-Injected: 1\r\nb.pdf', 'latin1')],
  ['double-quote', Buffer.from('a"b.pdf', 'latin1')],
];

const only = (process.env.PROBE_ONLY || '').split(',').filter(Boolean);
const onlyAttacks = (process.env.PROBE_ATTACKS || '').split(',').filter(Boolean);
const log = (line) => process.stdout.write(`${line}\n`);
const load = () => fs.readFileSync('/proc/loadavg', 'utf8').split(' ')[0];
const mb = (bytes) => (bytes / 1e6).toFixed(1);

function startTimeOf(pid) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

class Server {
  constructor(adapter, profile, port) {
    this.child = fork(path.join(__dirname, 'server.js'), [adapter, profile, String(port)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    this.pid = this.child.pid;
    this.start = startTimeOf(this.pid);
    this.conns = [];
    this.waiters = [];
    this.child.on('message', (message) => {
      if (message.type === 'conn') this.conns.push(message);
      this.waiters = this.waiters.filter((waiter) => !waiter(message));
    });
  }

  expect(type, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${type} message from the server`)), timeoutMs);
      this.waiters.push((message) => {
        if (message.type !== type) return false;
        clearTimeout(timer);
        resolve(message);
        return true;
      });
      this.child.once('exit', () => reject(new Error('the server exited')));
    });
  }

  async collect(count, timeoutMs) {
    const until = Date.now() + timeoutMs;
    while (this.conns.length < count && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    const taken = this.conns;
    this.conns = [];
    return taken;
  }

  async stop() {
    let recorded;
    try {
      recorded = startTimeOf(this.pid);
    } catch {
      return;
    }
    if (recorded !== this.start) throw new Error(`pid ${this.pid} no longer matches the recorded start time; not killing`);
    this.child.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (startTimeOf(this.pid) === this.start) this.child.kill('SIGKILL');
        resolve();
      }, 5000);
      this.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

async function runAttack(server, port, adapter, profile, attack) {
  const tag = `adapter=${adapter} profile=${profile} attack=${attack} load=${load()}`;
  server.conns = [];
  if (attack === 'declared' || attack === 'declared-close') {
    const result = await attacks.declared(port, DECLARED_BYTES, attack === 'declared-close');
    const [conn] = await server.collect(1, 6000);
    log(`${tag} offered_mb=${mb(DECLARED_BYTES)} server_read_mb=${conn ? mb(conn.bytesRead) : 'unknown'} status=${result.status} seconds=${result.seconds.toFixed(1)} closed_seconds=${result.closedSeconds.toFixed(1)}`);
  } else if (attack === 'chunked') {
    const result = await attacks.chunked(port, CHUNKED_BYTES);
    const [conn] = await server.collect(1, 6000);
    log(`${tag} offered_mb=${mb(CHUNKED_BYTES)} server_read_mb=${conn ? mb(conn.bytesRead) : 'unknown'} client_wrote_mb=${mb(result.clientSent)} status=${result.status} seconds=${result.seconds.toFixed(1)} closed_seconds=${result.closedSeconds.toFixed(1)}`);
  } else if (attack === 'slow-headers') {
    const result = await attacks.slowHeaders(port, 100);
    const [conn] = await server.collect(1, 6000);
    log(`${tag} server_read_bytes=${conn ? conn.bytesRead : 'unknown'} status=${result.status} seconds=${result.seconds.toFixed(1)} closed_seconds=${result.closedSeconds.toFixed(1)}`);
  } else if (attack === 'slow-body') {
    const result = await attacks.slowBody(port, 100);
    const [conn] = await server.collect(1, 6000);
    log(`${tag} server_read_bytes=${conn ? conn.bytesRead : 'unknown'} status=${result.status} seconds=${result.seconds.toFixed(1)} closed_seconds=${result.closedSeconds.toFixed(1)}`);
  } else if (attack === 'parallel') {
    server.child.send({ type: 'rss-reset' });
    const results = await Promise.all(Array.from({ length: PARALLEL.clients }, () => attacks.valid(port, PARALLEL.bytes, 'parallel.bin')));
    server.child.send({ type: 'rss-get' });
    const rss = await server.expect('rss', 10000);
    const counts = {};
    for (const result of results) counts[result.status] = (counts[result.status] ?? 0) + 1;
    const statuses = Object.entries(counts).map(([status, count]) => `${status}x${count}`).join(',');
    log(`${tag} clients=${PARALLEL.clients} slots=4 upload_mb=${mb(PARALLEL.bytes)} statuses=${statuses} peak_rss_mib=${(rss.peak / 1048576).toFixed(0)}`);
  } else if (attack === 'names') {
    for (const [label, name] of NAMES) {
      const result = await attacks.valid(port, 16, name);
      const view = attacks.jsonOf(result.body);
      const codes = view && view.codepoints ? view.codepoints.join(',') : 'none';
      log(`${tag} case=${label} status=${result.status} handler_saw_codepoints=${codes}`);
    }
  }
}

async function main() {
  log(`machine: node ${process.version}, ${os.cpus().length} cores, ${os.platform()} ${os.arch()}, load average at start ${load()}`);
  log(`attack sizes: cap 25 MiB, declared body ${mb(DECLARED_BYTES)} MB, chunked offer ${mb(CHUNKED_BYTES)} MB, ${PARALLEL.clients} parallel uploads of ${mb(PARALLEL.bytes)} MB against 4 slots`);
  let port = 18100 + (process.pid % 500);
  for (const profile of PROFILES) {
    if (only.length && !only.includes(profile.name)) continue;
    for (const adapter of profile.adapters) {
      port += 1;
      const server = new Server(adapter, profile.name, port);
      try {
        await server.expect('ready');
        server.child.send({ type: 'settings' });
        const settings = await server.expect('settings', 5000);
        log(`server adapter=${adapter} profile=${profile.name} pid_start_recorded=yes headers_timeout_ms=${settings.headersTimeout} request_timeout_ms=${settings.requestTimeout} checking_interval_ms=${settings.connectionsCheckingInterval}`);
        for (const attack of profile.attacks) if (!onlyAttacks.length || onlyAttacks.includes(attack)) await runAttack(server, port, adapter, profile.name, attack);
      } finally {
        await server.stop();
      }
    }
  }
  log('done');
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});
