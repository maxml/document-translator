import { afterEach, describe, expect, it } from '@jest/globals';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

describe('answers', () => {
  it('returns the same marked translation every time and serves the other routes', async () => {
    const { url } = await start();
    const first = await (await translate(url, 'Good morning')).json();
    const second = await (await translate(url, 'Good morning')).json();
    expect(first).toEqual({ translatedText: '[stand-in uk] Good morning' });
    expect(second).toEqual(first);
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
    await script(url, { match: { path: '/translate' }, hang: true });
    const outcome = await fetch(`${url}/translate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Hi', source: 'en', target: 'uk' }),
      signal: AbortSignal.timeout(500),
    }).then(
      () => 'answered',
      () => 'hung',
    );
    expect(outcome).toBe('hung');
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
});
