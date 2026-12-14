// Builds the same two pages (sign in, and a protected page that shows progress from an event stream) in three options,
// starts each, and prints per option: whether the protected page is refused before any script runs when no session
// cookie is sent, the size of the JavaScript the protected page loads, and the build time.
// Servers are started from here; each pid is recorded with its start time and stopped only by that record.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, 'work');
const cookie = 'session=probe';
const children = [];

function startTimeOf(pid) {
  // Field 22 of /proc/<pid>/stat, in clock ticks since boot. The command name (field 2) may hold spaces, so cut after ')'.
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

function stopRecorded() {
  for (const { pid, started } of children) {
    let current = null;
    try {
      current = startTimeOf(pid);
    } catch {
      continue; // already gone
    }
    if (current === started) {
      process.kill(pid, 'SIGTERM');
      console.log(`stopped pid ${pid} by record (start time ${started})`);
    } else {
      console.log(`pid ${pid} does not match its record, not stopped`);
    }
  }
}

function load() {
  return loadavg()[0].toFixed(2);
}

function timed(label, command, args, cwd) {
  const before = load();
  const t0 = process.hrtime.bigint();
  const run = spawnSync(command, args, {
    cwd,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', CI: '1' },
    encoding: 'utf8',
  });
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  if (run.status !== 0) {
    console.log(run.stdout?.slice(-2000), run.stderr?.slice(-2000));
    throw new Error(`${label} failed with status ${run.status}`);
  }
  return { seconds, before, after: load() };
}

async function waitUp(port) {
  for (let i = 0; i < 150; i += 1) {
    try {
      await fetch(`http://127.0.0.1:${port}/sign-in`, { redirect: 'manual' });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(`nothing answered on port ${port}`);
}

function start(label, command, args, cwd, port) {
  const child = spawn(command, args, { cwd, stdio: 'ignore', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' } });
  children.push({ pid: child.pid, started: startTimeOf(child.pid), label });
  return waitUp(port);
}

const get = (port, route, withCookie) =>
  fetch(`http://127.0.0.1:${port}${route}`, { redirect: 'manual', headers: withCookie ? { cookie } : {} });

function scriptsOf(html) {
  const inline = [];
  const sources = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const src = /\bsrc="([^"]+)"/.exec(match[1]);
    if (src) sources.push(src[1]);
    else if (match[2].trim() !== '') inline.push(match[2]);
  }
  return { inline, sources };
}

async function measureOption(name, port, build, protectedPath, gatePath) {
  const out = (line) => console.log(`${name}: ${line}`);
  const refused = await get(port, protectedPath, false);
  const refusedBody = await refused.text();
  const scriptInBody = /<script\b/.test(refusedBody);
  const isRefusal = ([301, 302, 303, 307, 308, 401, 403].includes(refused.status)) && !scriptInBody;
  out(`protected page without a session cookie: status ${refused.status}, location ${refused.headers.get('location') ?? 'none'}, script tags in body ${(refusedBody.match(/<script\b/g) ?? []).length}, refused before any script runs: ${isRefusal ? 'yes' : 'no'}`);

  if (gatePath) {
    const gated = await get(port, gatePath, false);
    const gatedBody = await gated.text();
    const gateScripts = (gatedBody.match(/<script\b/g) ?? []).length;
    out(`same page with the check in the browser only, without a session cookie: status ${gated.status}, script tags in body ${gateScripts}, refused before any script runs: ${[301, 302, 303, 307, 308, 401, 403].includes(gated.status) && gateScripts === 0 ? 'yes' : 'no'}`);
  } else {
    out('same page with the check in the browser only: not built in this option');
  }

  const served = await get(port, protectedPath, true);
  const html = await served.text();
  out(`protected page with a session cookie: status ${served.status}`);
  const { inline, sources } = scriptsOf(html);
  let raw = inline.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  let zipped = inline.reduce((sum, text) => sum + gzipSync(text).length, 0);
  for (const src of sources) {
    const body = Buffer.from(await (await get(port, src, true)).arrayBuffer());
    raw += body.length;
    zipped += gzipSync(body).length;
  }
  out(`client JavaScript of the protected page: ${sources.length} files and ${inline.length} inline scripts, ${raw} bytes, ${zipped} bytes gzipped`);

  const stream = await get(port, '/events', true);
  const text = await stream.text();
  const events = (text.match(/^id: \d+$/gm) ?? []).length;
  const noCookie = await get(port, '/events', false);
  out(`event stream: ${events} events with a session cookie, status ${noCookie.status} without one`);

  if (build) {
    out(`build time: ${build.seconds.toFixed(1)} seconds, load average ${build.before} before and ${build.after} after`);
  } else {
    out('build time: 0.0 seconds, there is no build step');
  }
}

async function main() {
  console.log(`probe web-framework, started ${new Date().toISOString().slice(0, 10)}, node ${process.version}, load average ${load()} at start`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  cpSync(path.join(here, 'options'), work, { recursive: true });

  const node = process.execPath;
  const nextBin = path.join(here, 'node_modules/next/dist/bin/next');
  const viteBin = path.join(here, 'node_modules/vite/bin/vite.js');

  const nextBuild = timed('next build', node, [nextBin, 'build'], path.join(work, 'next'));
  const viteBuild = timed('vite build', node, [viteBin, 'build'], path.join(work, 'spa'));

  try {
    await start('next', node, [nextBin, 'start', '-p', '4101'], path.join(work, 'next'), 4101);
    await start('spa', node, ['server.mjs', 'dist', '4102'], path.join(work, 'spa'), 4102);
    await start('templates', node, ['server.mjs', '4103'], path.join(work, 'templates'), 4103);
    await measureOption('next', 4101, nextBuild, '/jobs/demo', '/client-gate/demo');
    await measureOption('spa', 4102, viteBuild, '/jobs/demo', '/client-gate/demo');
    await measureOption('templates', 4103, null, '/jobs/demo', null);
  } finally {
    stopRecorded();
  }
  writeFileSync(path.join(work, 'done'), 'done\n');
  console.log(`finished, load average ${load()}`);
}

main().catch((error) => {
  console.log(`FAILED: ${error.message}`);
  stopRecorded();
  process.exitCode = 1;
});
