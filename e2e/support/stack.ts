// Harness for the resilience e2e: one compose project of its own (named per run), helpers to drive the public API,
// to kill, start and restart services of that project only, and to read the engine stand-in's request log.
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pdfNetworkEnv } from './subnet';

const ROOT = resolve(__dirname, '..', '..');
export const PROJECT = `dtres-${Date.now()}-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
let standIn = true;
/**
 * Call before `startStack` to run the stack with the real translation engine (compose/translate-engine.yml) instead of
 * the stand-in. Every test file has its own copy of this module, so the choice belongs to that file's stack alone.
 */
export function useRealEngine(): void {
  standIn = false;
}
const composeFiles = (): string[] => [
  'docker-compose.yml',
  ...(standIn ? ['compose/overrides/engine-stand-in.yml'] : []),
  'e2e/compose.test-storage.yml',
];
const composeArgs = (): string[] => ['compose', '-p', PROJECT, ...composeFiles().flatMap((file) => ['-f', file])];
export const MARK = `[stand-in uk ${String.fromCodePoint(0x443, 0x43a)}] `;
const DOCKER_CONFIG = mkdtempSync(join(tmpdir(), 'dtres-docker-'));

let apiPort = 0;
let webPort = 0;
let adminPort = 0;
let started = false;

/** Every published host port of the stack is chosen here: the compose defaults (3000, 3100, 4000) clash with whatever else runs on the host. */
export const hostPortEnv = (): Record<string, string> => ({
  API_PORT: String(apiPort),
  WEB_PORT: String(webPort),
  ADMIN_PORT: String(adminPort),
});

const env = (): NodeJS.ProcessEnv => ({
  ...process.env,
  DOCKER_CONFIG,
  ...hostPortEnv(),
  ...pdfNetworkEnv(),
  OPENAI_API_KEY: 'dummy-key-for-tests',
});

export function compose(args: string[], timeoutMs = 900000): string {
  return execFileSync('docker', [...composeArgs(), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    env: env(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function logs(services: string[] = ['worker', 'api']): string {
  const r = spawnSync('docker', [...composeArgs(), 'logs', '--no-color', '--tail=150', ...services], {
    cwd: ROOT,
    encoding: 'utf8',
    env: env(),
  });
  return `${r.stdout}\n${r.stderr}`;
}

/** Three distinct free host ports: all three are held open together, so none can repeat. */
export async function allocateHostPorts(): Promise<void> {
  const held = await Promise.all([0, 1, 2].map(() => holdPort()));
  [apiPort, webPort, adminPort] = held.map((h) => h.port);
  await Promise.all(held.map((h) => h.release()));
}

function holdPort(): Promise<{ port: number; release: () => Promise<void> }> {
  return new Promise((ok, fail) => {
    const server = createServer();
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      ok({ port, release: () => new Promise<void>((done) => server.close(() => done())) });
    });
  });
}

/** The PDF engine network range and the worker's address on it as compose renders them with the harness environment; starts nothing. */
export function renderedPdfNetwork(): { subnet: string | undefined; workerAddress: string | undefined; autoRange: string | undefined } {
  const json = JSON.parse(compose(['config', '--format', 'json'])) as {
    networks?: Record<string, { ipam?: { config?: { subnet?: string; ip_range?: string }[] } }>;
    services: Record<string, { networks?: Record<string, { ipv4_address?: string } | null> }>;
  };
  return {
    subnet: json.networks?.['pdf-internal']?.ipam?.config?.[0]?.subnet,
    autoRange: json.networks?.['pdf-internal']?.ipam?.config?.[0]?.ip_range,
    workerAddress: json.services.worker?.networks?.['pdf-internal']?.ipv4_address,
  };
}

/** The host ports the stack would publish with the harness environment; starts nothing. */
export function publishedHostPorts(): number[] {
  const json = JSON.parse(compose(['config', '--format', 'json'])) as {
    services: Record<string, { ports?: { published?: string | number }[] }>;
  };
  return Object.values(json.services).flatMap((svc) => (svc.ports ?? []).map((p) => Number(p.published)));
}

export async function startStack(): Promise<void> {
  await allocateHostPorts();
  console.log(`resilience compose project: ${PROJECT}, ports: ${JSON.stringify(hostPortEnv())}`);
  started = true; // set before up so a half-started project is still removed
  try {
    // A cold image build on a loaded machine took 14 to 16 minutes in the first runs, longer than the old 15 minute cap.
    compose(['up', '-d', '--build', '--wait'], 1500000);
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    console.error(`compose up failed: ${e.message}\n${e.stdout ?? ''}\n${e.stderr ?? ''}\n${logs(['migrate', 'postgres', 'worker', 'api'])}`);
    throw error;
  }
}

export function stopStack(): void {
  if (!started) return;
  // Exactly this run's project: containers, its volumes and the images it built.
  compose(['down', '--volumes', '--rmi', 'local'], 300000);
}

/** Kill (SIGKILL), no graceful stop, of the named services of this project. No names: every service. */
export const kill = (...services: string[]): string => compose(['kill', ...services]);
export const start = (...services: string[]): string => compose(['start', ...services]);
export const restart = (...services: string[]): string => compose(['restart', ...services]);
/** Starts every stopped container of the project and waits until all are healthy; volumes are kept. */
export const upAll = (): string => compose(['up', '-d', '--wait']);

// ---- kills by a recorded container id ----
// The id of each container is read from compose once, while the service is up, and kept. A kill or a start then goes
// to that id and nothing else: no name or pattern is searched for, so no process outside this project can be hit.
const recordedIds = new Map<string, string>();

/** Records the container id of each service of this project; throws when a service has no container. */
export function recordContainers(...services: string[]): void {
  for (const service of services) {
    const id = compose(['ps', '-a', '-q', service]).trim();
    if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error(`no container id for service ${service}: "${id}"`);
    recordedIds.set(service, id);
  }
}

function recordedId(service: string): string {
  const id = recordedIds.get(service);
  if (id === undefined) throw new Error(`container of ${service} was not recorded; call recordContainers first`);
  return id;
}

/** SIGKILL of the recorded containers, in the order given. */
export function killRecorded(...services: string[]): void {
  for (const service of services) execFileSync('docker', ['kill', '--signal', 'KILL', recordedId(service)], { env: env(), stdio: 'pipe' });
}

/** Starts the recorded containers again (the same container, so the published port and the volumes are unchanged). */
export function startRecorded(...services: string[]): void {
  for (const service of services) execFileSync('docker', ['start', recordedId(service)], { env: env(), stdio: 'pipe' });
}

/** True while the recorded container of `service` is running. */
export function isRunning(service: string): boolean {
  const out = execFileSync('docker', ['inspect', '--format', '{{.State.Running}}', recordedId(service)], { env: env(), encoding: 'utf8' });
  return out.trim() === 'true';
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface User {
  email: string;
  cookie: string;
}

/**
 * fetch rejects with a TypeError of the realm that owns fetch, not of the jest test context, so `instanceof TypeError`
 * is false for it (the cause of the "fetch failed: other side closed" failure of the whole-stack restart scenario).
 * The name and the message are the stable part.
 */
export function isNetworkFailure(error: unknown): boolean {
  // No `instanceof Error` either: that is false for an error of the other realm. Read the fields.
  const e = error as { name?: unknown; message?: unknown } | null;
  return typeof e === 'object' && e !== null && e.name === 'TypeError' && typeof e.message === 'string' && /fetch failed/.test(e.message);
}

export async function raw(path: string, init: RequestInit = {}, user?: User): Promise<Response> {
  const headers = new Headers(init.headers);
  if (user) headers.set('cookie', user.cookie);
  // After the API container was killed and started again, the client may reuse a keep-alive socket the old process held
  // ("other side closed"). A read is repeated on a fresh connection; a write is never repeated here.
  const attempts = (init.method ?? 'GET') === 'GET' ? 3 : 1;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetch(`http://127.0.0.1:${apiPort}${path}`, { ...init, headers });
    } catch (error) {
      if (attempt >= attempts || !isNetworkFailure(error)) throw error;
      await sleep(300);
    }
  }
}

export async function registerUser(label: string): Promise<User> {
  const email = `${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const credentials = JSON.stringify({ email, password: 'e2e-password-12345' });
  const headers = { 'content-type': 'application/json' };
  const reg = await raw('/auth/register', { method: 'POST', headers, body: credentials });
  if (reg.status !== 201) throw new Error(`register -> ${reg.status} ${await reg.text()}`);
  const ses = await raw('/auth/session', { method: 'POST', headers, body: credentials });
  if (ses.status !== 200) throw new Error(`session -> ${ses.status} ${await ses.text()}`);
  return { email, cookie: ses.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
}

export interface Upload {
  status: number;
  body: string;
  json: Record<string, unknown> | undefined;
}

export async function upload(
  user: User,
  key: string,
  content: Buffer | string,
  filename = 'doc.md',
  type = 'text/markdown',
  query = 'targetLanguage=uk&sourceLanguage=en',
): Promise<Upload> {
  const form = new FormData();
  form.append('file', new Blob([typeof content === 'string' ? content : new Uint8Array(content)], { type }), filename);
  const res = await raw(`/jobs?${query}`, { method: 'POST', headers: { 'idempotency-key': key }, body: form }, user);
  const body = await res.text();
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(body) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  return { status: res.status, body, json };
}

export async function submit(user: User, key: string, content: string): Promise<string> {
  const r = await upload(user, key, content);
  if (r.status !== 202) throw new Error(`POST /jobs -> ${r.status} ${r.body}`);
  return r.json!.id as string;
}

export interface Status {
  state: string;
  units: { done: number; dead: number; total: number };
  error_code: string | null;
}

/** The status, or undefined while the API is unreachable or answers a 5xx (a restart is in progress). */
export async function status(user: User, id: string): Promise<Status | undefined> {
  try {
    const res = await raw(`/jobs/${id}`, {}, user);
    if (res.status >= 500) return undefined;
    if (res.status !== 200) throw new Error(`GET /jobs/${id} -> ${res.status} ${await res.text()}`);
    return (await res.json()) as Status;
  } catch (error) {
    if (isNetworkFailure(error)) return undefined; // fetch failed: connection refused or reset
    throw error;
  }
}

export type Probe = { kind: 'network' } | { kind: 'http'; status: number; state?: string; done?: number };

/** One status request with no retry: what a client polling a job sees right now, a connection error or an HTTP answer. */
export async function probeStatus(user: User, id: string): Promise<Probe> {
  try {
    const res = await fetch(`http://127.0.0.1:${apiPort}/jobs/${id}`, { headers: { cookie: user.cookie }, signal: AbortSignal.timeout(5000) });
    const text = await res.text();
    if (res.status !== 200) return { kind: 'http', status: res.status };
    const body = JSON.parse(text) as Status;
    return { kind: 'http', status: 200, state: body.state, done: body.units.done };
  } catch (error) {
    const e = error as { name?: unknown };
    if (isNetworkFailure(error) || e.name === 'TimeoutError') return { kind: 'network' };
    throw error;
  }
}

/** Waits until `done` units are settled and the job is still running. */
export async function waitUnits(user: User, id: string, done: number, deadlineMs = 90000): Promise<Status> {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    const s = await status(user, id);
    if (s && s.units.done >= done) return s;
    if (s && (s.state === 'succeeded' || s.state === 'failed')) {
      throw new Error(`job ${id} ended (${s.state}) before ${done} units were settled: the engine is too fast to kill into`);
    }
    await sleep(150);
  }
  throw new Error(`step waitUnits: job ${id} had fewer than ${done} settled units after ${deadlineMs} ms\n${logs()}`);
}

export async function waitTerminal(user: User, id: string, deadlineMs: number): Promise<Status> {
  const end = Date.now() + deadlineMs;
  let last: Status | undefined;
  while (Date.now() < end) {
    last = (await status(user, id)) ?? last;
    if (last && ['succeeded', 'failed', 'cancelled', 'expired'].includes(last.state)) return last;
    await sleep(500);
  }
  throw new Error(
    `step waitTerminal: job ${id} not terminal within ${deadlineMs} ms; last ${JSON.stringify(last)}\n${logs(['worker', 'api', 'postgres'])}`,
  );
}

export async function output(user: User, id: string): Promise<string> {
  const res = await raw(`/jobs/${id}/output`, {}, user);
  const body = await res.text();
  if (res.status !== 200) throw new Error(`GET /jobs/${id}/output -> ${res.status} ${body}`);
  return body;
}

/** The services this stack defines (rendered by compose; starts nothing). */
export function stackServices(): string[] {
  return compose(['config', '--services']).split('\n').map((s) => s.trim()).filter((s) => s !== '');
}

/** What the translation engine container itself answers for one sentence, asked from inside that container. */
export function askTranslateEngine(text: string, source: string, target: string): string {
  const script = [
    'import json, sys, urllib.request',
    'body = json.dumps({"q": sys.argv[1], "source": sys.argv[2], "target": sys.argv[3], "format": "text"}).encode()',
    'request = urllib.request.Request("http://127.0.0.1:5000/translate", body, {"Content-Type": "application/json"})',
    'print(json.dumps(json.load(urllib.request.urlopen(request, timeout=60))))',
  ].join('\n');
  const out = compose(['exec', '-T', 'translate-engine', 'python3', '-c', script, text, source, target], 120000);
  const answer = JSON.parse(out.trim().split('\n').pop() as string) as { translatedText?: string };
  return answer.translatedText ?? '';
}

/** The whole status of a job as the API answers it (every field), for the checks that read more than the state. */
export async function fullStatus(user: User, id: string): Promise<Record<string, unknown>> {
  const res = await raw(`/jobs/${id}`, {}, user);
  if (res.status !== 200) throw new Error(`GET /jobs/${id} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as Record<string, unknown>;
}

/** GET /jobs/:id/output (with `as` when given): the status, the content type and the bytes. */
export async function outputBytes(user: User, id: string, as?: string): Promise<{ status: number; contentType: string; bytes: Buffer }> {
  const res = await raw(`/jobs/${id}/output${as === undefined ? '' : `?as=${as}`}`, {}, user);
  return { status: res.status, contentType: res.headers.get('content-type') ?? '', bytes: Buffer.from(await res.arrayBuffer()) };
}

const PDF_TEXT_SCRIPT = [
  'import sys, json, pymupdf',
  'doc = pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf")',
  'print(json.dumps({"pages": doc.page_count, "text": "\\n".join(page.get_text("text") for page in doc)}))',
].join('\n');

/**
 * The page count and the text of a PDF, read with the PDF reader inside the engine image (the repository parses no PDF
 * content itself). The bytes go in through standard input; nothing is written in the container.
 */
export function pdfText(bytes: Buffer): { pages: number; text: string } {
  const out = execFileSync('docker', [...composeArgs(), 'exec', '-T', 'pdf-engine', 'python', '-c', PDF_TEXT_SCRIPT], {
    cwd: ROOT,
    env: env(),
    input: bytes,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out.trim().split('\n').pop() as string) as { pages: number; text: string };
}

/** The engine's POST /translate requests: the text `q` of each, in arrival order. */
export function engineRequests(): string[] {
  const out = compose([
    'exec', '-T', 'engine-stand-in', 'node', '-e',
    "fetch('http://127.0.0.1:5000/_stand-in/log?path=/translate').then(r=>r.json()).then(j=>console.log(JSON.stringify(j.requests.map(x=>x.body&&x.body.q))))",
  ]);
  return JSON.parse(out.trim().split('\n').pop() as string) as string[];
}

/** Slows every translate request by `delayMs`, so a kill lands inside a document. Lost when the stand-in restarts. */
export function slowEngine(delayMs: number): void {
  const script = JSON.stringify({ match: { path: '/translate' }, delayMs, times: 100000 });
  compose([
    'exec', '-T', 'engine-stand-in', 'node', '-e',
    `fetch('http://127.0.0.1:5000/_stand-in/script',{method:'POST',headers:{'content-type':'application/json'},body:${JSON.stringify(script)}}).then(r=>process.exit(r.ok?0:1))`,
  ]);
}

/** Removes every scripted delay or failure of the stand-in, so the next `slowEngine` is the one that applies. */
export function clearEngineScript(): void {
  compose([
    'exec', '-T', 'engine-stand-in', 'node', '-e',
    "fetch('http://127.0.0.1:5000/_stand-in/script',{method:'DELETE'}).then(r=>process.exit(r.ok?0:1))",
  ]);
}

/** The regular files under `dir` in the worker container, as paths relative to it, sorted. Starts nothing. */
export function workerFiles(dir: string): string[] {
  const out = compose(['exec', '-T', 'worker', 'sh', '-c', `cd '${dir}' && find . -type f | sort`]);
  return out.split('\n').map((line) => line.trim()).filter((line) => line !== '').map((line) => line.replace(/^\.\//, ''));
}

/** Rows of a SQL query against the stack's database, as text. */
export function sql(query: string): string {
  return compose(['exec', '-T', 'postgres', 'sh', '-c', `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "${query}"`]).trim();
}

// ---- documents ----

/** A Markdown document of one heading and `n` paragraphs, each one unit and unique to `seed`. */
export function makeDoc(seed: string, n: number): { source: string; units: string[] } {
  const units = [`Report ${seed}`];
  const lines = [`# ${units[0]}`, ''];
  for (let i = 1; i <= n; i += 1) {
    const text = `Paragraph ${i} of ${seed} states fact number ${i * 7 + seed.length} about the quarter.`;
    units.push(text);
    lines.push(text, '');
  }
  return { source: lines.join('\n'), units };
}

/** What an uninterrupted run produces: every unit carries the stand-in marker. */
export function expectedOutput(doc: { source: string; units: string[] }): string {
  let out = doc.source;
  for (const unit of [...doc.units].reverse()) out = out.replace(unit, `${MARK}${unit}`);
  return out;
}
