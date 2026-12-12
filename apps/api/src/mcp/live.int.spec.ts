import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { migratedDatabase, type TestDb } from '../../../../packages/db/test/helpers/database';

// The MCP door as it ships, from outside: the built API and worker as separate processes on a throwaway migrated
// database, the engine stand-in as a process, and the official MCP client library over HTTP. The REST door and the
// MCP door sit on the same intake here, not on a fake. Nothing calls an outside service.
// Needs the built outputs: pnpm --filter "api^..." build, pnpm --filter "worker^..." build, then api and worker.

const ROOT = resolve(__dirname, '../../../..');
const SOURCE = ['# Quarterly report', '', 'Revenue grew by 42 percent.', '', '- First action item', '- Second action item', ''].join('\n');
const MARK = '[stand-in uk ';

interface Reply {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
}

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

function dotenv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of require('node:fs').readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

/** The built outputs are not in git; a checkout without them builds them once, as the images do. */
// It runs each workspace package's own build script in dependency order, without the package manager (which a
// sealed test run does not have on its path).
function ensureBuilt(): void {
  const packages = new Map<string, { dir: string; build?: string; deps: string[] }>();
  for (const parent of ['apps', 'packages']) {
    for (const entry of readdirSync(join(ROOT, parent))) {
      const file = join(ROOT, parent, entry, 'package.json');
      if (!existsSync(file)) continue;
      const json = JSON.parse(readFileSync(file, 'utf8')) as { name: string; scripts?: { build?: string }; dependencies?: Record<string, string> };
      const deps = Object.entries(json.dependencies ?? {}).filter(([, range]) => range.startsWith('workspace:')).map(([name]) => name);
      packages.set(json.name, { dir: join(ROOT, parent, entry), build: json.scripts?.build, deps });
    }
  }
  const order: string[] = [];
  const visit = (name: string): void => {
    if (order.includes(name) || !packages.has(name)) return;
    for (const dep of packages.get(name)!.deps) visit(dep);
    order.push(name);
  };
  visit('api');
  visit('worker');
  for (const name of order) {
    const pkg = packages.get(name)!;
    if (pkg.build === undefined || existsSync(join(pkg.dir, 'dist'))) continue;
    const bins = [join(pkg.dir, 'node_modules/.bin'), join(ROOT, 'node_modules/.bin')].join(':');
    const run = spawnSync('sh', ['-c', pkg.build], { cwd: pkg.dir, encoding: 'utf8', timeout: 600_000, env: { ...process.env, PATH: `${bins}:${process.env.PATH ?? ''}` } });
    if (run.status !== 0) throw new Error(`build of ${name} failed: ${String(run.error)} ${String(run.stdout).slice(-1500)} ${String(run.stderr).slice(-1500)}`);
  }
}

async function waitFor(what: string, probe: () => Promise<boolean>, timeoutMs: number, logs?: () => string): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await probe().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${what} did not become ready within ${timeoutMs} ms\n${logs?.() ?? ''}`);
}

describe('the MCP door against a running API process, a worker and the engine stand-in', () => {
  const children: ChildProcess[] = [];
  const logs: Record<string, string> = {};
  let db: TestDb;
  let dir: string;
  let api = '';
  let engine = '';
  let alice = '';
  let bob = '';
  const clients: Client[] = [];

  function start(name: string, args: string[], env: Record<string, string>): ChildProcess {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { PATH: process.env.PATH ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    logs[name] = '';
    child.stdout!.on('data', (c: Buffer) => (logs[name] += c.toString()));
    child.stderr!.on('data', (c: Buffer) => (logs[name] += c.toString()));
    children.push(child);
    return child;
  }

  async function rest(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${api}${path}`, init);
  }

  async function newToken(): Promise<string> {
    const credentials = JSON.stringify({ email: `live-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, password: 'live-password-12345' });
    const headers = { 'content-type': 'application/json' };
    expect((await rest('/auth/register', { method: 'POST', headers, body: credentials })).status).toBe(201);
    const session = await rest('/auth/session', { method: 'POST', headers, body: credentials });
    expect(session.status).toBe(200);
    const cookie = session.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const created = await rest('/tokens', { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify({ name: 'editor' }) });
    expect(created.status).toBe(201);
    return ((await created.json()) as { token: string }).token;
  }

  async function connect(token: string): Promise<Client> {
    const client = new Client({ name: 'live-editor', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${api}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    clients.push(client);
    return client;
  }

  const call = async (client: Client, name: string, args: Record<string, unknown>): Promise<Reply> =>
    (await client.callTool({ name, arguments: args })) as unknown as Reply;
  const data = (reply: Reply): any => JSON.parse(reply.content[0]!.text);

  async function untilDone(client: Client, jobId: string): Promise<Reply> {
    const end = Date.now() + 120_000;
    for (;;) {
      const reply = await call(client, 'get_translation', { job_id: jobId });
      const state = data(reply).state;
      if (state === 'succeeded') return reply;
      if (state === 'failed' || reply.isError === true || Date.now() > end) throw new Error(`job ${jobId} ended as ${JSON.stringify(reply)}\n${logs.worker}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  async function engineRequests(): Promise<number> {
    const log = (await (await fetch(`${engine}/_stand-in/log?path=/translate`)).json()) as { count: number };
    return log.count;
  }

  beforeAll(async () => {
    ensureBuilt();
    dir = await mkdtemp(join(tmpdir(), 'dt-mcp-live-'));
    db = await migratedDatabase();
    const [apiPort, workerPort, enginePort] = await Promise.all([freePort(), freePort(), freePort()]);
    api = `http://127.0.0.1:${apiPort}`;
    engine = `http://127.0.0.1:${enginePort}`;
    const base = {
      ...dotenv(join(ROOT, '.env.example')),
      NODE_ENV: 'development',
      DATABASE_URL: db.appUrl,
      STORAGE_UPLOAD_ROOT: join(dir, 'uploads'),
      STORAGE_RESULT_ROOT: join(dir, 'results'),
      STORAGE_FREE_FLOOR_BYTES: '1',
      STORAGE_FREE_FLOOR_PERCENT: '0',
      TRANSLATE_ENGINE_URL: engine,
      OPENAI_API_KEY: 'not-a-real-key',
      LOG_LEVEL: 'warn',
      PUBLIC_API_URL: api,
    };
    start('engine', ['services/engine-stand-in/server.mjs'], { PORT: String(enginePort), LOG_FILE: join(dir, 'engine.log') });
    start('worker', ['apps/worker/dist/index.js'], { ...base, PORT: String(workerPort) });
    start('api', ['apps/api/dist/index.js'], { ...base, PORT: String(apiPort) });
    await waitFor('engine stand-in', async () => (await fetch(`${engine}/_stand-in/health`)).ok, 30_000);
    const shown = (): string => `api log:\n${logs.api}\nworker log:\n${logs.worker}`;
    await waitFor('api', async () => (await fetch(`${api}/healthz/live`)).ok, 90_000, shown);
    await waitFor('worker', async () => (await fetch(`http://127.0.0.1:${workerPort}/healthz/live`)).ok, 90_000, shown);
    alice = await newToken();
    bob = await newToken();
  }, 900_000);

  afterAll(async () => {
    await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
    // Only the processes this file spawned, by the handle recorded at spawn.
    for (const child of children) child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 1500));
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
    await db?.drop().catch(() => undefined);
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  }, 60_000);

  test('no token and a wrong token are answered 401 with the bearer challenge, over raw HTTP and with the client', async () => {
    const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } };
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
    for (const auth of [undefined, 'Bearer dtp_00000000000000000000000000000000000000000000000000', 'Bearer not-a-token']) {
      const res = await fetch(`${api}/mcp`, { method: 'POST', headers: auth === undefined ? headers : { ...headers, authorization: auth }, body: JSON.stringify(initialize) });
      expect(res.status).toBe(401);
      expect(res.headers.get('www-authenticate')).toMatch(/^Bearer/);
    }
    await expect(connect('dtp_wrong')).rejects.toBeDefined();
  });

  test('a document is translated end to end through MCP alone: list tools, start, poll, read the result', async () => {
    const client = await connect(alice);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['get_translation', 'list_translations', 'translate_document']);

    const before = await engineRequests();
    const started = await call(client, 'translate_document', { target_language: 'uk', source_language: 'en', text: SOURCE, file_name: 'report.md' });
    expect(started.isError).toBeUndefined();
    const { job_id: jobId, state } = data(started);
    expect(state).toBe('queued');

    const done = await untilDone(client, jobId);
    expect(data(done)).toMatchObject({ id: jobId, state: 'succeeded', result: 'inline' });
    const text = done.content[1]!.text;
    expect(text).toContain(`${MARK}`);
    // Three translatable units (heading, paragraph, two list items) reached the engine: the stand-in logged them.
    expect(text.split(MARK).length - 1).toBe(4);
    expect(text.split(/\[stand-in uk [^\]]*\] /).join('')).toBe(SOURCE);
    expect((await engineRequests()) - before).toBe(4);

    const listed = data(await call(client, 'list_translations', {}));
    expect(listed.translations.map((t: any) => t.job_id)).toContain(jobId);
    console.log(`live run: job ${jobId} succeeded through MCP, engine requests ${(await engineRequests()) - before}`);
  }, 180_000);

  test('a file on disk goes through the command the start tool returns, and its result is read back through MCP', async () => {
    const client = await connect(alice);
    const start = data(await call(client, 'translate_document', { target_language: 'uk', source_language: 'en' }));
    expect(start.state).toBe('upload_required');
    const file = join(dir, 'from-disk.md');
    await writeFile(file, SOURCE);
    const command = (start.command as string).replace('<PATH_TO_FILE>', `'${file}'`);
    const run = spawnSync('sh', ['-c', command], { env: { PATH: process.env.PATH ?? '', DOCUMENT_TRANSLATOR_TOKEN: alice }, encoding: 'utf8' });
    expect(run.status).toBe(0);
    const jobId = (JSON.parse(run.stdout) as { id: string }).id;
    const done = await untilDone(client, jobId);
    expect(done.content[1]!.text.split(MARK).length - 1).toBe(4);
    // Running the same command again is the same job, not a second translation.
    const again = spawnSync('sh', ['-c', command], { env: { PATH: process.env.PATH ?? '', DOCUMENT_TRANSLATOR_TOKEN: alice }, encoding: 'utf8' });
    expect((JSON.parse(again.stdout) as { id: string }).id).toBe(jobId);
  }, 180_000);

  test("another account's job reads as not found, and its list does not show it", async () => {
    const aliceClient = await connect(alice);
    const bobClient = await connect(bob);
    const mine = data(await call(aliceClient, 'list_translations', {})).translations[0].job_id as string;
    const foreign = await call(bobClient, 'get_translation', { job_id: mine });
    expect(foreign.isError).toBe(true);
    expect(data(foreign).code).toBe('job_not_found');
    const missing = await call(bobClient, 'get_translation', { job_id: '00000000-0000-4000-8000-000000000000' });
    // The same answer apart from the per-request correlation id.
    const { correlation_id: _a, ...foreignShown } = data(foreign);
    const { correlation_id: _b, ...missingShown } = data(missing);
    expect(missingShown).toEqual(foreignShown);
    expect(data(await call(bobClient, 'list_translations', {})).translations).toEqual([]);
    expect(JSON.stringify(foreign)).not.toContain('stand-in');
  });

  test('an unsupported file is refused with a code and a next step, by the tool and by the upload command', async () => {
    const client = await connect(alice);
    const viaText = await call(client, 'translate_document', { target_language: 'uk', source_language: 'en', text: 'MZ binary', file_name: 'tool.exe' });
    expect(viaText.isError).toBe(true);
    expect(data(viaText)).toMatchObject({ code: 'unsupported_type' });
    expect(data(viaText).next_step).toBeTruthy();

    const start = data(await call(client, 'translate_document', { target_language: 'uk', source_language: 'en' }));
    const file = join(dir, 'tool.exe');
    await writeFile(file, 'MZ binary');
    const command = (start.command as string).replace('<PATH_TO_FILE>', `'${file}'`).replace('curl -sS', 'curl -sS -w "\\n%{http_code}"');
    const run = spawnSync('sh', ['-c', command], { env: { PATH: process.env.PATH ?? '', DOCUMENT_TRANSLATOR_TOKEN: alice }, encoding: 'utf8' });
    const [body, status] = [run.stdout.slice(0, run.stdout.lastIndexOf('\n')), run.stdout.slice(run.stdout.lastIndexOf('\n') + 1)];
    expect(Number(status)).toBe(415);
    expect(JSON.parse(body)).toMatchObject({ code: 'unsupported_type' });
    expect(await readFile(file, 'utf8')).toBe('MZ binary');
  });
});
