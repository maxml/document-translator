import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { enqueueIn, errCode, itemRows, seedJob, setupQueueEnv, sleep, teardownQueueEnv, waitFor } from '../test/queue-helpers';

const ROOT = path.resolve(__dirname, '../../..');
const HANDLER = 'apps/worker/src/zz-fixture/handler.ts';
const STARTUP = 'apps/worker/src/zz-fixture/startup.ts';
// The fixture's kind is one the deadlines module gives a handler deadline to (a kind with none is refused at start).
const KIND = 'chat-turn';
const tempRoots: string[] = [];
let env: any;
// Each case loads the worker from source and starts it against a database; on a loaded machine (load 48 here)
// that took longer than 30 s and failed the first two cases. 120 s is the package's own testTimeout.
jest.setTimeout(120_000);

function handlerSource(kind: string, name: string): string {
  return `export const kind = '${kind}'; export const deadline = 30; export async function handle(held: any, signal: any) { (globalThis as any).__dt021.push({ what: 'handle', name: '${name}', held, signal }); }`;
}

function startupSource(name: string, order: number, fail = false): string {
  const body = fail ? `throw new Error('hook failed');` : `(globalThis as any).__dt021.push({ what: 'hook', name: '${name}' });`;
  return `export const order = ${order};
export function run() { ${body} }`;
}

function makeRoot(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt021-'));
  tempRoots.push(root);
  const configDir = path.join(ROOT, 'tools/gen');
  const configs = fs.readdirSync(configDir).filter((name) => name.startsWith('barrels.config.') && name.endsWith('.json'));
  if (configs.length > 0) {
    fs.mkdirSync(path.join(root, 'tools/gen'), { recursive: true });
    for (const config of configs) {
      fs.copyFileSync(path.join(configDir, config), path.join(root, 'tools/gen', config));
    }
  }
  for (const [relative, contents] of Object.entries(files)) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  }
  return root;
}

function gen(root: string, ...extra: string[]) {
  const result = spawnSync(
    process.execPath,
    [path.join(ROOT, 'tools/gen/barrels.mjs'), '--root', root, ...extra],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
  );
  return { status: result.status, stderr: result.stderr };
}

function barrels(root: string): { handlers: any[]; hooks: any[] } {
  const handlerFile = path.join(root, 'apps/worker/src/generated/handlers.ts');
  const hookFile = path.join(root, 'apps/worker/src/generated/startup-hooks.ts');
  let handlers: any[] = [];
  let hooks: any[] = [];
  jest.isolateModules(() => {
    handlers = require(handlerFile).workerHandlers;
    hooks = fs.existsSync(hookFile) ? require(hookFile).workerStartupHooks : [];
  });
  return { handlers, hooks };
}

function records(): any[] { return (globalThis as any).__dt021; }
function worker(): any { return require('../../../apps/worker/src/main'); }
function start(handlers: any[], hooks: any[]): Promise<any> {
  return worker().startWorker({ databaseUrl: env.db.appUrl, handlers, hooks });
}
function compiled(files: Record<string, string>) {
  const root = makeRoot(files);
  expect(gen(root).status).toBe(0);
  return barrels(root);
}
async function withWorker(handlers: any[], hooks: any[], run: () => Promise<void>): Promise<void> {
  const started = await start(handlers, hooks);
  try { await run(); } finally { await started.stop(); }
}
async function rejectedStart(handlers: any[], hooks: any[]): Promise<any> {
  let started: any;
  try {
    started = await start(handlers, hooks);
  } catch (error) {
    return error;
  } finally {
    if (started) await started.stop();
  }
  throw new Error('startWorker unexpectedly resolved');
}

describe('worker discovery', () => {
  beforeAll(async () => {
    env = await setupQueueEnv({ kinds: [KIND] });
  });
  afterAll(async () => {
    for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
    if (env) await teardownQueueEnv(env);
  });
  beforeEach(() => {
    (globalThis as any).__dt021 = [];
  });

  it('a fixture handler and hook are picked up and the handler receives its held attempt and a signal', async () => {
    const { handlers, hooks } = compiled({
      [HANDLER]: handlerSource(KIND,'zz-fixture'),
      [STARTUP]: startupSource('zz-fixture', 1),
    });
    const { jobId } = await seedJob(env, { units: 0, state: 'running' });
    await withWorker(handlers, hooks, async () => {
      const { itemId } = await enqueueIn(env, { kind: KIND, data: { jobId } });
      await waitFor(async () => records().some((record) => record.what === 'handle'));
      const all = records();
      const handle = all.find((record) => record.what === 'handle');
      expect(all.filter((record) => record.what === 'hook')).toHaveLength(1);
      expect(all.findIndex((record) => record.what === 'hook')).toBeLessThan(all.findIndex((record) => record.what === 'handle'));
      expect(handle.held.itemId).toBe(itemId);
      expect(handle.held.retryCount).toBe(0);
      expect(handle.held.kind).toBe(KIND);
      expect(handle.signal.aborted).toBe(false);
      expect(typeof handle.signal.addEventListener).toBe('function');
    });
  });

  it('the main entry registers nothing by name', () => {
    const source = fs.readFileSync(path.join(ROOT, 'apps/worker/src/main.ts'), 'utf8');
    const specifiers = Array.from(source.matchAll(/\b(?:from\s+|import\s+)['"]([^'"]+)['"]/g), (match) => match[1]);
    const local = specifiers.filter((specifier) => specifier.startsWith('./'));
    for (const specifier of local) {
      if (specifier === './generated/handlers' || specifier === './generated/startup-hooks') continue;
      expect(specifier.endsWith('/handler')).toBe(false);
      expect(specifier.endsWith('/startup')).toBe(false);
    }
    expect(local).toContain('./generated/handlers');
    expect(local).toContain('./generated/startup-hooks');
  });

  it('an item of a failed, a cancelled and a succeeded job is completed and the handler is not called', async () => {
    const jobs: any[] = [];
    for (const state of ['failed', 'cancelled', 'succeeded', 'running']) {
      const seeded = await seedJob(env, { units: 0, state });
      jobs.push({ ...seeded, state });
    }
    const { handlers, hooks } = compiled({ [HANDLER]: handlerSource(KIND,'zz-fixture') });
    await withWorker(handlers, hooks, async () => {
      for (const job of jobs) {
        job.itemId = (await enqueueIn(env, { kind: KIND, data: { jobId: job.jobId } })).itemId;
      }
      const runningItemId = jobs[3].itemId;
      await waitFor(async () => records().some((record) => record.what === 'handle' && record.held.itemId === runningItemId));
      let terminalRows: any[][] = [];
      await waitFor(async () => {
        terminalRows = await Promise.all(
          jobs.slice(0, 3).map((job) => itemRows(env, KIND, job.jobId)),
        );
        return terminalRows.every((rows) => rows.length === 1 && rows[0].state === 'completed');
      });
      expect(terminalRows.flat().map((row) => row.state)).toEqual(['completed', 'completed', 'completed']);
      const handles = records().filter((record) => record.what === 'handle');
      expect(handles.map((record) => record.held.itemId)).toEqual([runningItemId]);
    });
  });

  it('a failing hook stops the start, names the hook and fetches nothing', async () => {
    const { jobId } = await seedJob(env, { units: 0, state: 'running' });
    const { itemId } = await enqueueIn(env, { kind: KIND, data: { jobId } });
    const { handlers, hooks } = compiled({
      [HANDLER]: handlerSource(KIND,'zz-fixture'),
      [STARTUP]: startupSource('zz-fixture', 1, true),
    });
    const error = await rejectedStart(handlers, hooks);
    expect(errCode(error)).toBe('startup_hook_failed');
    expect(error.hook).toBe('apps/worker/src/zz-fixture/startup.ts');
    await sleep(4000);
    const rows = await itemRows(env, KIND, jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: itemId, state: 'created', retry_count: 0 });
    expect(records().filter((record) => record.what === 'handle')).toHaveLength(0);
  });

  it('two handlers that export one kind stop the start with both named', async () => {
    const { handlers, hooks } = compiled({
      'apps/worker/src/zz-a/handler.ts': handlerSource(KIND,'zz-a'),
      'apps/worker/src/zz-b/handler.ts': handlerSource(KIND,'zz-b'),
    });
    const error = await rejectedStart(handlers, hooks);
    expect(errCode(error)).toBe('duplicate_kind');
    expect(error.paths).toEqual([
      'apps/worker/src/zz-a/handler.ts',
      'apps/worker/src/zz-b/handler.ts',
    ]);
  });

  it('the hooks run in the order they declare, once each, before the first fetch', async () => {
    const { handlers, hooks } = compiled({
      [HANDLER]: handlerSource(KIND,'zz-fixture'),
      'apps/worker/src/zz-one/startup.ts': startupSource('zz-one', 2),
      'apps/worker/src/zz-two/startup.ts': startupSource('zz-two', 1),
    });
    const { jobId } = await seedJob(env, { units: 0, state: 'running' });
    await withWorker(handlers, hooks, async () => {
      await enqueueIn(env, { kind: KIND, data: { jobId } });
      await waitFor(async () => records().some((record) => record.what === 'handle'));
      const all = records();
      expect(all.filter((record) => record.what === 'hook').map((record) => record.name)).toEqual(['zz-two', 'zz-one']);
      const firstHandle = all.findIndex((record) => record.what === 'handle');
      expect(firstHandle).toBeGreaterThan(1);
    });
  });

  it('the generator check fails when a generated barrel is out of date', () => {
    const root = makeRoot({ [HANDLER]: handlerSource(KIND,'zz-fixture') });
    expect(gen(root).status).toBe(0);
    expect(gen(root, '--check').status).toBe(0);
    const late = path.join(root, 'apps/worker/src/zz-late/handler.ts');
    fs.mkdirSync(path.dirname(late), { recursive: true });
    fs.writeFileSync(late, handlerSource(KIND,'zz-late'));
    expect(gen(root, '--check').status).toBe(1);
    expect(gen(root).status).toBe(0);
    expect(gen(root, '--check').status).toBe(0);
  });

  it('the repository worker barrels are current and the worker generator config exists', () => {
    const checked = spawnSync(
      process.execPath, [path.join(ROOT, 'tools/gen/barrels.mjs'), '--check'],
      { cwd: ROOT, env: { ...process.env, NODE_OPTIONS: '' } },
    );
    expect(checked.status).toBe(0);
    const configPath = path.join(ROOT, 'tools/gen/barrels.config.worker.json');
    expect(fs.existsSync(configPath)).toBe(true);
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    expect(Array.isArray(config.conventions)).toBe(true);
  });
});
