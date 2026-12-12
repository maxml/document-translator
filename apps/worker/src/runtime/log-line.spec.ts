import { formatLogLine } from './log-line';

const NOW = new Date('2026-12-12T03:00:00.000Z');
const parse = (line: string): Record<string, unknown> => JSON.parse(line) as Record<string, unknown>;

// The runbook tells the on-call engineer to grep the worker output for these strings. They are the contract.
describe('the worker log line (D-8)', () => {
  it('is one JSON object ending in a newline with ts, level, service and msg, and keeps the event fields', () => {
    const line = formatLogLine({ event: 'failure_not_recorded', itemId: 'i1', kind: 'unit', message: 'db down' }, NOW);
    expect(line.endsWith('\n')).toBe(true);
    expect(line.trim().split('\n')).toHaveLength(1);
    expect(parse(line)).toEqual({
      ts: '2026-12-12T03:00:00.000Z',
      level: 'error',
      service: 'worker',
      msg: 'failure_not_recorded',
      event: 'failure_not_recorded',
      itemId: 'i1',
      kind: 'unit',
      message: 'db down',
    });
  });

  it.each([
    ['failure_not_recorded', 'error'],
    ['fetch_failed', 'error'],
    ['job_reaper_failed', 'error'],
    ['handler_failed', 'error'],
    ['handler_deadline_exceeded', 'error'],
    ['unit_dead', 'error'],
    ['stale_attempt', 'warn'],
  ])('writes the event %s at level %s, so grep for "level":"error" finds a failing worker', (event, level) => {
    const line = formatLogLine({ event }, NOW);
    expect(line).toContain(`"level":"${level}"`);
  });

  it('writes an event that nobody listed at warn, never at info', () => {
    expect(parse(formatLogLine({ event: 'something_new' }, NOW)).level).toBe('warn');
    expect(parse(formatLogLine({}, NOW)).level).toBe('warn');
  });

  it('writes a code as err.code, nested the way the logger package writes it, so grep for "code":"unit_dead" finds it', () => {
    const line = formatLogLine({ event: 'unit_dead', code: 'unit_dead', reason: 'delivery_limit' }, NOW);
    expect(line).toContain('"err":{"code":"unit_dead"}');
    expect(parse(line).err).toEqual({ code: 'unit_dead' });
    expect(parse(line).code).toBeUndefined();
    expect(parse(formatLogLine({ event: 'fetch_failed' }, NOW)).err).toBeUndefined();
  });

  it('does not let a field of the event replace the envelope', () => {
    const out = parse(formatLogLine({ event: 'unit_dead', level: 'debug', ts: 'yesterday', service: 'api', msg: 'fine' }, NOW));
    expect(out).toMatchObject({ level: 'error', ts: '2026-12-12T03:00:00.000Z', service: 'worker', msg: 'unit_dead' });
  });
});
