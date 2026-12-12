import { afterEach, describe, expect, it } from '@jest/globals';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const ROOT = process.cwd();
const SERVER = join(ROOT, 'services/engine-stand-in/server.mjs');
const children = [];
const dirs = [];

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function start(logFile) {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH ?? '', PORT: String(port), ...(logFile ? { LOG_FILE: logFile } : {}) },
    stdio: 'ignore',
  });
  children.push(child);
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(`${url}/_stand-in/health`)).ok) return { url, child };
    } catch {
      await new Promise((done) => setTimeout(done, 50));
    }
  }
  throw new Error('the stand-in did not start');
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((done) => {
    child.once('exit', done);
    child.kill('SIGTERM'); // the handle of the process this spec started, nothing else
  });
}

afterEach(async () => {
  for (const child of children.splice(0)) await stop(child);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const post = (url, path, body) =>
  fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const script = (url, body) => post(url, '/_stand-in/script', body);
const translate = (url, q = 'Hello') => post(url, '/translate', { q, source: 'en', target: 'uk', format: 'text' });

// The marker names Ukrainian in its own script: the two letters U+0443 U+043A.
const UK_NAME = String.fromCodePoint(0x443, 0x43a);

describe('answers', () => {
  it('writes the Ukrainian marker in Cyrillic, so the product script check accepts the answer', async () => {
    const { url } = await start();
    const { translatedText } = await (await translate(url, 'Good morning to you all')).json();
    expect(translatedText).toMatch(/\p{Script=Cyrillic}/u);
  });

  it('returns the same marked translation every time and serves the other routes', async () => {
    const { url } = await start();
    const first = await (await translate(url, 'Good morning')).json();
    const second = await (await translate(url, 'Good morning')).json();
    expect(first).toEqual({ translatedText: `[stand-in uk ${UK_NAME}] Good morning` });
    expect(second).toEqual(first);
    const german = await (await post(url, '/translate', { q: 'Good morning', source: 'en', target: 'de' })).json();
    expect(german).toEqual({ translatedText: '[stand-in de de] Good morning' });
    expect(await (await fetch(`${url}/health`)).json()).toEqual({ status: 'ok' });
    expect((await (await fetch(`${url}/spec`)).json()).info.version).toBe('1.10.0');
    const languages = await (await fetch(`${url}/languages`)).json();
    expect(languages.find((l) => l.code === 'en').targets).toEqual(expect.arrayContaining(['uk', 'de']));
    expect(await (await post(url, '/detect', { q: 'Hello' })).json()).toEqual([{ confidence: 90, language: 'en' }]);
    expect((await post(url, '/translate', { q: 'Hi', source: 'en', target: 'xx' })).status).toBe(400);
    expect((await fetch(`${url}/nothing`)).status).toBe(404);

    // Time grows with the size of the text: a short text is answered at once, a large one takes a while.
    let begun = Date.now();
    await translate(url, 'Hello');
    expect(Date.now() - begun).toBeLessThan(100);
    begun = Date.now();
    await translate(url, 'Hello world. '.repeat(400));
    expect(Date.now() - begun).toBeGreaterThanOrEqual(90);
  });
});

describe('scripted failures', () => {
  it('scripted failures are served and the control route is not published on the host', async () => {
    const { url } = await start();

    // A 5xx for the next two translate requests only.
    expect((await script(url, { match: { path: '/translate' }, status: 503, times: 2 })).status).toBe(200);
    expect((await translate(url)).status).toBe(503);
    expect((await fetch(`${url}/health`)).status).toBe(200); // another path is not matched
    expect((await translate(url)).status).toBe(503);
    expect((await translate(url)).status).toBe(200);

    // A 429 carries Retry-After.
    await script(url, { match: { path: '/translate' }, status: 429, retryAfterS: 7 });
    const limited = await translate(url);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('7');
    expect((await translate(url)).status).toBe(200);

    // A delay, then the normal answer.
    await script(url, { match: { path: '/translate' }, delayMs: 400 });
    const begun = Date.now();
    expect((await translate(url)).status).toBe(200);
    expect(Date.now() - begun).toBeGreaterThanOrEqual(380);

    // A hung response never answers; the next request is served.
    // The request must stay pending until the client's own abort, and be rejected with that abort: an
    // immediate transport error (a destroyed socket) is not a hang.
    await script(url, { match: { path: '/translate' }, hang: true });
    const aborter = new AbortController();
    const abortReason = new Error('client gave up');
    let settledAt;
    const pending = fetch(`${url}/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Hi', source: 'en', target: 'uk' }),
      signal: aborter.signal,
    }).then(
      () => ({ answered: true }),
      (error) => {
        settledAt = Date.now();
        return { error };
      },
    );
    await new Promise((done) => setTimeout(done, 500));
    expect(settledAt).toBeUndefined(); // still pending after 500 ms
    const abortedAt = Date.now();
    aborter.abort(abortReason);
    const outcome = await pending;
    expect(outcome.answered).toBeUndefined();
    expect(outcome.error).toBe(abortReason); // rejected with the client's own abort, not a transport error
    expect(settledAt).toBeGreaterThanOrEqual(abortedAt);
    expect((await translate(url)).status).toBe(200);

    // Nothing is left pending, and a bad script is refused.
    expect(await (await fetch(`${url}/_stand-in/script`)).json()).toEqual({ pending: [] });
    expect((await script(url, { status: 200 })).status).toBe(400);
    expect((await script(url, { times: 0, status: 500 })).status).toBe(400);
    expect((await script(url, {})).status).toBe(400);
    await script(url, { status: 500, times: 5 });
    await fetch(`${url}/_stand-in/script`, { method: 'DELETE' });
    expect((await translate(url)).status).toBe(200);

    // The override publishes no port and puts the stand-in on the internal network only.
    const override = parse(readFileSync(join(ROOT, 'compose/overrides/engine-stand-in.yml'), 'utf8'));
    const service = override.services['engine-stand-in'];
    expect(service.ports).toBeUndefined();
    expect(service.expose).toBeUndefined();
    expect(Object.keys(service.networks)).toEqual(['engine-internal']);
    expect(override.services['translate-engine'].profiles).toEqual(['real-engine']);
    // The default stack does not include the override.
    const root = readFileSync(join(ROOT, 'docker-compose.yml'), 'utf8');
    expect(root).not.toMatch(/stand-in/);
    for (const fragment of parse(root).include) {
      expect(readFileSync(join(ROOT, fragment), 'utf8')).not.toMatch(/engine-stand-in/);
    }
  });
});

describe('request log', () => {
  it('lists every engine request, not the control routes, and survives a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dt074-log-'));
    dirs.push(dir);
    const file = join(dir, 'requests.jsonl');
    const first = await start(file);
    await translate(first.url, 'one');
    await translate(first.url, 'two');
    await fetch(`${first.url}/health`);
    const all = await (await fetch(`${first.url}/_stand-in/log`)).json();
    expect(all.count).toBe(3);
    expect(all.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /translate', 'POST /translate', 'GET /health']);
    expect(all.requests[0].body.q).toBe('one');
    expect((await (await fetch(`${first.url}/_stand-in/log?path=/translate`)).json()).count).toBe(2);
    // A scripted failure is a request too.
    await script(first.url, { status: 500 });
    await translate(first.url);
    expect((await (await fetch(`${first.url}/_stand-in/log?path=/translate`)).json()).count).toBe(3);

    await stop(first.child);
    const second = await start(file);
    expect((await (await fetch(`${second.url}/_stand-in/log?path=/translate`)).json()).count).toBe(3);
    await translate(second.url);
    expect((await (await fetch(`${second.url}/_stand-in/log?path=/translate`)).json()).count).toBe(4);
    await fetch(`${second.url}/_stand-in/log`, { method: 'DELETE' });
    expect((await (await fetch(`${second.url}/_stand-in/log`)).json()).count).toBe(0);
  });

  it('a request after recovery from a torn last line is still counted after the next restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dt074-torn-'));
    dirs.push(dir);
    const file = join(dir, 'requests.jsonl');
    const whole = JSON.stringify({ at: 1, method: 'POST', path: '/translate', bodyBytes: 0 });
    writeFileSync(file, `${whole}\n{"path":"/translate"`); // a kill cut the last append: no brace, no newline
    const first = await start(file);
    expect((await (await fetch(`${first.url}/_stand-in/log?path=/translate`)).json()).count).toBe(1);
    await translate(first.url, 'after the tear');
    expect((await (await fetch(`${first.url}/_stand-in/log?path=/translate`)).json()).count).toBe(2);
    await stop(first.child);
    const second = await start(file);
    const log = await (await fetch(`${second.url}/_stand-in/log?path=/translate`)).json();
    expect(log.count).toBe(2);
    expect(log.requests.filter((r) => r.body?.q === 'after the tear')).toHaveLength(1);
  });
});

describe('stack.sh', () => {
  const STACK = join(ROOT, 'services/engine-stand-in/stack.sh');

  // A fake `docker` that records every call. STUB_EXISTING set: every label query finds a container (the
  // generated project name is already taken). STUB_ANSWER is what the client container prints for the
  // translation; the log route answers a count of 1.
  const EXACT = `{"translatedText":"[stand-in uk ${UK_NAME}] # Title\\n\\nHello world."}`;
  function fakeDocker() {
    const dir = mkdtempSync(join(tmpdir(), 'dt074-stack-'));
    dirs.push(dir);
    const calls = join(dir, 'calls.log');
    writeFileSync(
      join(dir, 'docker'),
      [
        '#!/bin/sh',
        'echo "$*" >> "$STUB_CALLS"',
        'case "$*" in',
        '  *"config --services"*)',
        '    case "$*" in *engine-stand-in.yml*) printf "engine-stand-in\\napi\\n";; *) printf "translate-engine\\napi\\n";; esac;;',
        '  *"label=com.docker.compose.project="*) [ -n "$STUB_EXISTING" ] && echo existing-id;;',
        '  *"/_stand-in/log"*) echo 1;;',
        '  *" run "*) printf "%s\\n" "$STUB_ANSWER";;',
        'esac',
        'exit 0',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    return { dir, calls };
  }
  const runStack = (stub, env) =>
    new Promise((resolve) => {
      const child = spawn('bash', [STACK], {
        env: { PATH: `${stub.dir}:${process.env.PATH ?? ''}`, STUB_CALLS: stub.calls, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      let stdout = '';
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.on('exit', (code) => resolve({ code, stderr, stdout }));
    });
  const calls = (stub) => (existsSync(stub.calls) ? readFileSync(stub.calls, 'utf8').split('\n').filter(Boolean) : []);

  it('refuses a caller-chosen project name before any docker call', async () => {
    const stub = fakeDocker();
    const result = await runStack(stub, { STACK_PROJECT: 'translator-dev' });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/STACK_PROJECT/);
    expect(calls(stub)).toEqual([]);
  });

  it('accepts the exact stand-in answer and does not claim a translation through the API', async () => {
    const stub = fakeDocker();
    const result = await runStack(stub, { STUB_ANSWER: EXACT });
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/stack: ok/);
    expect(result.stdout).not.toMatch(/\bA2\b|through the API|public API/);
  });

  it('rejects an answer that carries the marker but is not the exact expected response', async () => {
    const stub = fakeDocker();
    const result = await runStack(stub, { STUB_ANSWER: `{"translatedText":"[stand-in uk ${UK_NAME}] corrupted"}` });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/not the expected response/);
  });

  it('refuses a generated project that already has a container or a volume and never removes it', async () => {
    const stub = fakeDocker();
    const result = await runStack(stub, { STUB_EXISTING: '1' });
    expect(result.code).not.toBe(0);
    expect(result.stderr).toMatch(/already exists/);
    const lines = calls(stub);
    expect(lines.filter((line) => /\b(down|rm|prune)\b/.test(line))).toEqual([]);
    expect(lines.filter((line) => /\bup\b/.test(line))).toEqual([]);
  });

  it('gives every default run its own project name', async () => {
    const names = [];
    for (let i = 0; i < 2; i += 1) {
      const stub = fakeDocker();
      await runStack(stub, { STUB_ANSWER: EXACT });
      const up = calls(stub).find((line) => /\bup\b/.test(line));
      names.push(/-p (\S+)/.exec(up)?.[1]);
    }
    expect(names[0]).toMatch(/^dt074-stack-/);
    expect(names[1]).toMatch(/^dt074-stack-/);
    expect(names[0]).not.toBe(names[1]);
  });
});
