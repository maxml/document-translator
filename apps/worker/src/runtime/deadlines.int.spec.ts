import {
  setupWorkerEnv,
  spawnWorker,
  teardownWorkerEnv,
  waitFor,
  type WorkerEnv,
  type WorkerProc,
} from './test/worker-helpers';

const SHIPPED = {
  QUEUE_EXPIRY_S: '60',
  QUEUE_SUPERVISION_INTERVAL_S: '5',
  QUEUE_HEARTBEAT_INTERVAL_S: '15',
  RUN_REAPER_INTERVAL_S: '30',
  FENCED_TX_OVERHEAD_S: '6',
  FENCED_TX_ROWS: '200',
  FENCED_TX_PER_ROW_S: '0.02',
  FENCED_TX_CONNECTION_WAIT_S: '4',
  STOP_GRACE_PERIOD_S: '30',
};
const BROKEN = { ...SHIPPED, QUEUE_EXPIRY_S: '30' };

// Random port; no server is bound here.
function freePort(): number {
  return 41000 + Math.floor(Math.random() * 8999);
}

async function ping(port: number): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/healthz/live', {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const named = (p: WorkerProc, kind: string) => p.events.filter((e) => e.ev === kind);

let env: WorkerEnv | undefined;

afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

describe('both processes start on the shipped values, and each refuses to start with both values named when one base value is overridden to break a relation and when a kind is registered without a handler deadline', () => {
  test('the worker starts on the shipped values', async () => {
    env = await setupWorkerEnv();
    const port = freePort();
    const p = spawnWorker(env, { entry: 'worker', env: { ...SHIPPED, PORT: String(port) } });
    await waitFor(() => ping(port), { timeoutMs: 90_000, intervalMs: 500 });
    expect(p.exit).toBeNull();
    await p.kill();
  }, 180_000);

  test('the api starts on the shipped values', async () => {
    env = await setupWorkerEnv();
    const port = freePort();
    const p = spawnWorker(env, {
      entry: 'api',
      env: { ...SHIPPED, PORT: String(port), NODE_ENV: 'development' },
    });
    await waitFor(() => ping(port), { timeoutMs: 90_000, intervalMs: 500 });
    expect(p.exit).toBeNull();
    await p.kill();
  }, 180_000);

  test.each(['worker', 'api'] as const)(
    'the %s refuses to start on a broken relation and names both values',
    async (entry) => {
      env = await setupWorkerEnv();
      const port = freePort();
      const p = spawnWorker(env, {
        entry,
        env: { ...BROKEN, PORT: String(port), NODE_ENV: 'development' },
      });
      const gone = await p.waitExit(90_000);
      expect(typeof gone.code).toBe('number');
      expect(gone.code).not.toBe(0);
      // Exited on its own, not killed by the test.
      expect(gone.signal).toBeNull();
      expect(p.output).toContain('QUEUE_HEARTBEAT_INTERVAL_S');
      expect(p.output).toContain('QUEUE_EXPIRY_S');
      expect(p.output).toContain('35');
      expect(p.output).toContain('30');
      expect(await ping(port)).toBe(false);
    },
    180_000,
  );

  test('a kind registered without a handler deadline is refused before the first fetch', async () => {
    env = await setupWorkerEnv();
    const p = spawnWorker(env, { entry: 'fixture', env: { EXTRA_KIND: 'mystery' } });
    const gone = await p.waitExit(90_000);
    expect(typeof gone.code).toBe('number');
    expect(gone.code).not.toBe(0);
    const failed = named(p, 'START_FAILED');
    expect(failed).toHaveLength(1);
    const text = JSON.stringify(failed[0]);
    expect(text).toContain('mystery');
    expect(text).toContain('handler deadline');
    expect(named(p, 'READY')).toHaveLength(0);
    expect(named(p, 'HANDLE')).toHaveLength(0);
    expect(p.output).toContain('mystery');
  }, 180_000);

  test('the worker refuses to start with a broken relation through the fixture entry before any hook or fetch', async () => {
    env = await setupWorkerEnv();
    const p = spawnWorker(env, {
      entry: 'fixture',
      env: { QUEUE_EXPIRY_S: '10', QUEUE_HEARTBEAT_INTERVAL_S: '5' },
    });
    const gone = await p.waitExit(90_000);
    expect(typeof gone.code).toBe('number');
    expect(gone.code).not.toBe(0);
    const failed = named(p, 'START_FAILED');
    expect(failed).toHaveLength(1);
    const text = JSON.stringify(failed[0]);
    expect(text).toContain('12');
    expect(text).toContain('10');
    expect(text).toContain('QUEUE_EXPIRY_S');
    expect(named(p, 'READY')).toHaveLength(0);
  }, 180_000);
});
