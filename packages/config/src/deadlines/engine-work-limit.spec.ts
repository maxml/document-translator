import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertDeadlines, HANDLER_KINDS, loadDeadlines } from './index';

// The engine container ends a request after LT_TIMEOUT seconds. The engine call timeout must leave room for a request
// sent at the end of the start window to be ended by the engine before the worker stops waiting for it:
// ENGINE_TIMEOUT_S >= LT_TIMEOUT + ENGINE_BACKOFF_S + 3. A deployment sets ENGINE_TIMEOUT_S and ENGINE_BACKOFF_S
// through the environment, so the rule has to be refused where the deadlines are checked at start, not only in the
// example file.
const compose = readFileSync(join(__dirname, '../../../../compose/translate-engine.yml'), 'utf8');
const LT_TIMEOUT = Number(/LT_TIMEOUT:\s*'?\$\{ENGINE_WORK_LIMIT_S:-(\d+)\}'?/.exec(compose)?.[1]);
const KILL_DELAY_S = 3;

describe('the engine work limit and the engine call timeout', () => {
  it('reads the work limit of the engine container', () => {
    expect(LT_TIMEOUT).toBeGreaterThan(0);
  });

  it('refuses at start an engine call timeout shorter than the work limit plus the start window', () => {
    const backoff = 5;
    const tooShort = LT_TIMEOUT + backoff + KILL_DELAY_S - 1;
    const deadlines = loadDeadlines({ ENGINE_TIMEOUT_S: String(tooShort), ENGINE_BACKOFF_S: String(backoff) });
    expect(() => assertDeadlines(deadlines, HANDLER_KINDS, { pages: 3 })).toThrow(/LT_TIMEOUT/);
  });

  it('refuses at start a start window longer than the engine call timeout', () => {
    // Small values, so that no other relation (the engine call under the memo lease) is what refuses them.
    const deadlines = loadDeadlines({ ENGINE_TIMEOUT_S: '9', ENGINE_BACKOFF_S: '10' });
    expect(() => assertDeadlines(deadlines, HANDLER_KINDS, { pages: 3 })).toThrow(/ENGINE_BACKOFF_S/);
  });
});
