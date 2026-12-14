import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startFromEnvironment } from './environment';

const root = join(__dirname, '..', '..', '..');

/** The variables Compose hands the worker service: the example file it loads, then the service's own `environment`. */
function shippedWorkerEnvironment(): Record<string, string> {
  const service = readFileSync(join(root, 'compose', 'worker.yml'), 'utf8');
  expect(service).toContain('../.env.example');
  const env: Record<string, string> = {};
  for (const line of readFileSync(join(root, '.env.example'), 'utf8').split('\n')) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match !== null) env[match[1]!] = match[2]!;
  }
  const block = /\n {4}environment:\n((?: {6}.+\n)+)/.exec(service);
  for (const line of (block?.[1] ?? '').split('\n')) {
    const match = /^ {6}([A-Z][A-Z0-9_]*): '?([^']*)'?$/.exec(line);
    if (match !== null) env[match[1]!] = match[2]!;
  }
  return env;
}

describe('the worker entrypoint with the environment Compose provides', () => {
  test('the shipped environment names no DATABASE_URL', () => {
    expect(shippedWorkerEnvironment()['DATABASE_URL']).toBeUndefined();
  });

  test('it derives the application-role URL from the component variables and starts the worker with it', async () => {
    const env = shippedWorkerEnvironment();
    expect(env['APP_DB_USER']).toBeTruthy();
    const started: Array<{ databaseUrl: string }> = [];
    const worker = { queue: undefined, stop: async () => undefined } as never;
    await startFromEnvironment(env, (async (options: { databaseUrl: string }) => {
      started.push(options);
      return worker;
    }) as never);
    const user = encodeURIComponent(env['APP_DB_USER']!);
    const password = encodeURIComponent(env['APP_DB_PASSWORD']!);
    const database = encodeURIComponent(env['POSTGRES_DB']!);
    expect(started).toEqual([{ databaseUrl: `postgresql://${user}:${password}@${env['DB_HOST']}:${env['DB_PORT']}/${database}` }]);
  });

  test('the real entry file goes through startFromEnvironment and has no check of its own on DATABASE_URL', () => {
    const entry = readFileSync(join(__dirname, 'index.ts'), 'utf8');
    expect(entry).toContain("import { startFromEnvironment } from './environment'");
    expect(entry).toContain('startFromEnvironment(process.env, startWorker)');
    expect(entry).not.toMatch(/DATABASE_URL/);
    expect(entry).not.toMatch(/startWorker\(\s*\{/);
  });

  test('an explicit DATABASE_URL still wins, and with neither the start is refused before the worker is called', async () => {
    const start = jest.fn();
    await startFromEnvironment({ DATABASE_URL: 'postgresql://x:y@h:1/d' }, start as never);
    expect(start).toHaveBeenCalledWith({ databaseUrl: 'postgresql://x:y@h:1/d' });
    start.mockClear();
    await expect(startFromEnvironment({}, start as never)).rejects.toThrow(/DATABASE_URL/);
    expect(start).not.toHaveBeenCalled();
  });
});
