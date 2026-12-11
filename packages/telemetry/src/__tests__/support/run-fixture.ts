import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Why a subprocess: `@opentelemetry/instrumentation-http` (and -fastify) patch the
// libraries through a module-load hook. Jest runs test code in its own module
// registry, so the hook never fires there: probed in lane j with the real SDK, a
// server and a client under jest exported ZERO spans, the same code under plain
// node exported both. An end-to-end redaction test that only runs in jest would
// therefore pass with the instrumentation absent. The fixtures under ../fixtures
// run the PRODUCTION startTracing in a real node process (via tsx, workspace
// packages mapped to their source by fixtures/tsconfig.json) and print one
// `RESULT:<json>` line that the specs parse.
//
// Fixture rules (see the fixtures): `http` and `fastify` are required lazily, AFTER
// startTracing, exactly as a real entry point orders them.

const FIXTURES = path.resolve(__dirname, '../fixtures');

export interface DumpedSpan {
  name: string;
  kind: number;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  attributes: Record<string, unknown>;
  events: Array<{ name: string; attributes?: Record<string, unknown> }>;
  links: Array<{ traceId: string; spanId: string; attributes?: Record<string, unknown> }>;
  status: { code: number; message?: string };
  resource: Record<string, unknown>;
  scope: Record<string, unknown>;
}

export function runFixture<T>(name: string, env: Record<string, string> = {}): T {
  // `tsx/package.json` is an exported subpath; its `bin` points at dist/cli.mjs.
  const tsxPkg = require.resolve('tsx/package.json');
  const tsxCli = path.join(path.dirname(tsxPkg), 'dist', 'cli.mjs');
  const result = spawnSync(
    process.execPath,
    [tsxCli, '--tsconfig', path.join(FIXTURES, 'tsconfig.json'), path.join(FIXTURES, name)],
    {
      env: { ...process.env, NODE_ENV: 'test', ...env },
      encoding: 'utf8',
      timeout: 90_000,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  if (result.status !== 0) {
    throw new Error(
      `fixture ${name} exited with status ${result.status} signal ${result.signal}\n` +
        `stderr:\n${result.stderr}\nstdout:\n${result.stdout}`,
    );
  }
  const line = result.stdout.split('\n').find((l) => l.startsWith('RESULT:'));
  if (!line) {
    throw new Error(`fixture ${name} printed no RESULT line\nstdout:\n${result.stdout}`);
  }
  return JSON.parse(line.slice('RESULT:'.length)) as T;
}
