import { describe, it, expect } from '@jest/globals';
import { execFileSync } from 'node:child_process';

// The worker checks at start that the engine ends a request before the worker stops waiting for it, using the work
// limit it reads itself. The engine container takes its LT_TIMEOUT from the compose file. Whatever way the work limit
// is set for a `docker compose up`, both must see the same value, or the start check passes on a number the engine
// does not use.
function rendered(env) {
  const out = execFileSync('docker', ['compose', '-f', 'docker-compose.yml', 'config', '--format', 'json'], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const services = JSON.parse(out).services;
  return {
    engine: services['translate-engine'].environment.LT_TIMEOUT,
    worker: services.worker.environment.ENGINE_WORK_LIMIT_S,
  };
}

describe('the engine and the worker read one work limit', () => {
  it('agree on the shipped value', () => {
    const { engine, worker } = rendered({});
    expect(String(engine)).toBe(String(worker));
  });

  it('agree when the work limit is set in the environment of the compose command', () => {
    const { engine, worker } = rendered({ ENGINE_WORK_LIMIT_S: '55' });
    expect({ engine: String(engine), worker: String(worker) }).toEqual({ engine: '55', worker: '55' });
  });
});
