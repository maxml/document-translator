// Small supervisor that runs inside the locked-down service. One request per connection, one JSON line each way.
//   { op: 'start', child: 'net', deadlineMs: 10000 }  -> { pid, startTime }, at once, the child keeps running
//   { op: 'wait', pid }                               -> { exitCode, signal, timedOut, stdout }, when the child ended
//   { op: 'reap', pid, startTime }                    -> { result: 'gone' | 'killed' | 'left-alone' }
//   { op: 'alive', pid, startTime }                   -> { alive: boolean }
// The child names are a fixed list: the probe never runs a command a caller sends.
import net from 'node:net';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readProc, reap, isLive } from './proc.mjs';

const SOCKET = process.env.SUPERVISOR_SOCKET ?? '/run/sup/sock';
const here = path.dirname(fileURLToPath(import.meta.url));
const CHILDREN = new Set(['net', 'write', 'forkbomb', 'memory', 'sleeper']);
const runs = new Map(); // pid -> { done: Promise<result> }

const killGroup = (pid) => {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    process.kill(pid, 'SIGKILL');
  }
};

function start({ child, deadlineMs = 15_000 }) {
  if (!CHILDREN.has(child)) throw new Error(`unknown child ${child}`);
  const proc = spawn(process.execPath, [path.join(here, 'children', `${child}.mjs`)], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let stdout = '';
  proc.stdout.on('data', (d) => (stdout += d));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup(proc.pid);
  }, deadlineMs);
  const done = new Promise((resolve) => {
    proc.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      resolve({ exitCode, signal, timedOut, stdout: stdout.trim() });
    });
  });
  runs.set(proc.pid, { done });
  const info = readProc(proc.pid);
  return { pid: proc.pid, startTime: info?.startTime ?? null };
}

async function handle(req) {
  switch (req.op) {
    case 'start':
      return start(req);
    case 'wait': {
      const run = runs.get(req.pid);
      if (!run) throw new Error(`no run with pid ${req.pid}`);
      return run.done;
    }
    case 'reap':
      return { result: reap(req, { kill: killGroup }) };
    case 'alive': {
      const p = readProc(req.pid);
      return { alive: isLive(p) && p.startTime === String(req.startTime) };
    }
    default:
      throw new Error(`unknown op ${req.op}`);
  }
}

rmSync(SOCKET, { force: true });
net
  .createServer((sock) => {
    let buf = '';
    sock.on('data', async (d) => {
      buf += d;
      if (!buf.includes('\n')) return;
      let out;
      try {
        out = await handle(JSON.parse(buf));
      } catch (e) {
        out = { error: String(e.message ?? e) };
      }
      sock.end(JSON.stringify(out) + '\n');
    });
    sock.on('error', () => {});
  })
  .listen(SOCKET, () => console.log(`supervisor listening on ${SOCKET}`));
