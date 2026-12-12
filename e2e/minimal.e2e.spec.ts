// Minimal product acceptance: upload a Markdown file through the REST API, the worker translates it with the
// engine (the stand-in answers `[stand-in <lang>] <text>`), the user downloads the translated Markdown.
// Runs the real stack: postgres, migrations, api, worker, engine stand-in. No external service is called.
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pdfNetworkEnv } from './support/subnet';

const ROOT = resolve(__dirname, '..');
const PROJECT = `dte2e-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
const COMPOSE = ['compose', '-p', PROJECT, '-f', 'docker-compose.yml', '-f', 'compose/overrides/engine-stand-in.yml'];
// The stand-in answer is `[stand-in uk <two Cyrillic letters>] <text>`: the Cyrillic letters let the accepted-translation
// check see a translated block (a block with no letter of the target script is rejected as untranslated).
const MARK = `[stand-in uk ${String.fromCodePoint(0x443, 0x43a)}] `;

const LINK = 'https://example.com/dashboard?quarter=42&view=full';
const CODE = ['```ts', 'const total = 1042; // keep 42 as is', 'console.log(`total: ${total}`);', '```'].join('\n');
const SOURCE = [
  '# Quarterly report',
  '',
  `Revenue grew by 42 percent, see [the dashboard](${LINK}) for details.`,
  '',
  '- First action item',
  '- Second action item',
  '',
  CODE,
  '',
].join('\n');
// The translatable units: the heading, the paragraph and the two list items.
const UNIT_TEXTS = [
  'Quarterly report',
  `Revenue grew by 42 percent, see [the dashboard](${LINK}) for details.`,
  'First action item',
  'Second action item',
];

// The sandboxed runner has a read-only home: docker needs a writable client config folder.
const DOCKER_CONFIG = mkdtempSync(join(tmpdir(), 'dte2e-docker-'));
const baseEnv = (): NodeJS.ProcessEnv => ({
  ...process.env,
  DOCKER_CONFIG,
  API_PORT: String(apiPort),
  WEB_PORT: String(webPort),
  ADMIN_PORT: String(adminPort),
  ...pdfNetworkEnv(),
  OPENAI_API_KEY: 'sk-dummy-not-a-real-key',
});

let apiPort = 0;
let webPort = 0; // the web and admin ports are chosen too: the compose defaults 3000 and 3100 may be taken on the host
let adminPort = 0;
let started = false;
let cookie = '';

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => ok(port));
    });
  });
}

function compose(args: string[], timeoutMs = 900000): string {
  return execFileSync('docker', [...COMPOSE, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: baseEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function workerLogs(): string {
  const r = spawnSync('docker', [...COMPOSE, 'logs', '--no-color', '--tail=200', 'worker', 'api'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: baseEnv(),
  });
  return `${r.stdout}\n${r.stderr}`;
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie !== '') headers.set('cookie', cookie);
  return fetch(`http://127.0.0.1:${apiPort}${path}`, { ...init, headers });
}

function engineRequestCount(): number {
  const out = compose([
    'exec', '-T', 'engine-stand-in', 'node', '-e',
    "fetch('http://127.0.0.1:5000/_stand-in/log?path=/translate').then(r=>r.json()).then(j=>console.log(JSON.stringify({count:j.count})))",
  ]);
  return (JSON.parse(out.trim().split('\n').pop() as string) as { count: number }).count;
}

async function submit(key: string): Promise<string> {
  const form = new FormData();
  form.append('file', new Blob([SOURCE], { type: 'text/markdown' }), 'README.md');
  const res = await api('/jobs?targetLanguage=uk&sourceLanguage=en', {
    method: 'POST',
    headers: { 'idempotency-key': key },
    body: form,
  });
  const body = await res.text();
  if (res.status !== 202) throw new Error(`POST /jobs -> ${res.status} ${body}`);
  return (JSON.parse(body) as { id: string }).id;
}

async function waitSucceeded(id: string): Promise<void> {
  const deadline = Date.now() + 120000;
  let last = '';
  while (Date.now() < deadline) {
    const res = await api(`/jobs/${id}`);
    last = `${res.status} ${await res.text()}`;
    if (res.status === 200) {
      const body = JSON.parse(last.slice(4)) as { state?: string; status?: string };
      const state = body.state ?? body.status;
      if (state === 'succeeded') return;
      if (state === 'failed' || state === 'cancelled' || state === 'expired') break;
    } else {
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error(`job ${id} did not succeed. last status: ${last}\n--- worker/api logs ---\n${workerLogs()}`);
  throw new Error(`job ${id} did not succeed within 120 s; last status: ${last}`);
}

async function download(id: string): Promise<string> {
  const res = await api(`/jobs/${id}/output`);
  const body = await res.text();
  if (res.status !== 200) throw new Error(`GET /jobs/${id}/output -> ${res.status} ${body}`);
  return body;
}

beforeAll(async () => {
  apiPort = await freePort();
  do webPort = await freePort(); while (webPort === apiPort);
  do adminPort = await freePort(); while (adminPort === apiPort || adminPort === webPort);
  console.log(`e2e compose project: ${PROJECT}, api port: ${apiPort}`);
  started = true; // set before up so a half-started project is still removed
  try {
    compose(['up', '-d', '--build', '--wait']);
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    const ps = spawnSync('docker', [...COMPOSE, 'ps', '-a'], { cwd: ROOT, encoding: 'utf8', env: baseEnv() });
    console.error(`compose up failed: ${e.message}\n${e.stdout ?? ''}\n${e.stderr ?? ''}\n${ps.stdout}\n${workerLogs()}`);
    throw error;
  }
}, 1200000);

afterAll(() => {
  if (!started) return;
  // Exactly this run's project: containers, its volumes and the images it built.
  compose(['down', '--volumes', '--rmi', 'local'], 300000);
}, 400000);

describe('minimal product: upload Markdown, translate, download', () => {
  let firstJob = '';
  let unitCount = 0;

  it('creates an account and a session through the public API', async () => {
    const credentials = JSON.stringify({ email: `e2e-${Date.now()}@example.com`, password: 'e2e-password-12345' });
    const headers = { 'content-type': 'application/json' };
    const reg = await api('/auth/register', { method: 'POST', headers, body: credentials });
    const regBody = await reg.text();
    if (reg.status !== 201) throw new Error(`POST /auth/register -> ${reg.status} ${regBody}`);
    const ses = await api('/auth/session', { method: 'POST', headers, body: credentials });
    const sesBody = await ses.text();
    if (ses.status !== 200) throw new Error(`POST /auth/session -> ${ses.status} ${sesBody}`);
    const setCookie = ses.headers.getSetCookie();
    expect(setCookie.length).toBeGreaterThan(0);
    cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    const me = await api('/auth/me');
    expect(me.status).toBe(200);
  });

  it('translates an uploaded README.md and serves the output', async () => {
    firstJob = await submit(`e2e-key-1-${PROJECT}`);
    await waitSucceeded(firstJob);
    const output = await download(firstJob);

    // Structure unchanged: with the markers removed the document is the source, byte for byte.
    expect(output.split(MARK).join('')).toBe(SOURCE);
    // Every translatable unit carries the marker.
    for (const text of UNIT_TEXTS) expect(output).toContain(`${MARK}${text}`);
    expect(output.split(MARK).length - 1).toBe(UNIT_TEXTS.length);
    // Code block, link target and number are byte-identical.
    expect(output).toContain(CODE);
    expect(output).toContain(`](${LINK})`);
    expect(output).toContain('42 percent');
    expect(output.split('\n').filter((l) => l.startsWith('#') || l.startsWith('- ')).length).toBe(3);
  });

  it('sends one engine request per unit', () => {
    unitCount = engineRequestCount();
    expect(unitCount).toBe(UNIT_TEXTS.length);
  });

  it('serves the same document again from the memo with zero new engine requests', async () => {
    const second = await submit(`e2e-key-2-${PROJECT}`);
    expect(second).not.toBe(firstJob);
    await waitSucceeded(second);
    const output = await download(second);
    expect(output.split(MARK).join('')).toBe(SOURCE);
    expect(output.split(MARK).length - 1).toBe(UNIT_TEXTS.length);
    expect(engineRequestCount()).toBe(unitCount);
  });
});
