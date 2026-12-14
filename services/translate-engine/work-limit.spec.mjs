import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

// The engine does not notice a client that went away. Its process manager ends a process that worked longer than
// LT_TIMEOUT: an abort signal at the limit and a kill at the next check, about two seconds later.
const KILL_DELAY_S = 3;

const read = (path) => readFileSync(join(process.cwd(), path), 'utf8');
const service = parse(read('compose/translate-engine.yml')).services['translate-engine'];
const setting = (name) => Number(new RegExp(`^${name}=(.+)$`, 'm').exec(read('.env.example'))?.[1]);

describe('the engine ends its own work before the worker stops waiting for it', () => {
  it('a request sent at the end of the start window is dead before the call that sent it times out', () => {
    const limit = setting('ENGINE_WORK_LIMIT_S');
    expect(limit).toBeGreaterThan(0);
    expect(setting('ENGINE_BACKOFF_S') + limit + KILL_DELAY_S).toBeLessThanOrEqual(setting('ENGINE_TIMEOUT_S'));
  });

  it('the engine container takes its work limit from the one setting the worker reads, with the same default', () => {
    expect(service.environment.LT_TIMEOUT).toBe(`\${ENGINE_WORK_LIMIT_S:-${setting('ENGINE_WORK_LIMIT_S')}}`);
  });

  it('the worker and the API pass the same interpolation, with the same default, so they never read another value', () => {
    for (const file of ['compose/worker.yml', 'compose/api.yml']) {
      const [svc] = Object.values(parse(read(file)).services);
      expect(svc.environment.ENGINE_WORK_LIMIT_S).toBe(`\${ENGINE_WORK_LIMIT_S:-${setting('ENGINE_WORK_LIMIT_S')}}`);
    }
  });

  it('leaves a slow machine five times the longest string measured (1,819 characters in 9.2 s)', () => {
    expect(setting('ENGINE_WORK_LIMIT_S')).toBeGreaterThanOrEqual(5 * 9.2);
  });
});
