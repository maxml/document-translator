import type { HandlerEntry, HeldAttempt } from '@document-translator/queue';
import { countDelivery, recordFailure } from './counts';
import { runItem } from './item';
import type { ItemDeps } from './item';

jest.mock('./counts', () => ({ countDelivery: jest.fn(), recordFailure: jest.fn() }));

const JOB = '00000000-0000-4000-8000-000000000001';
const UNIT = '00000000-0000-4000-8000-000000000002';

function fixture(handle: () => Promise<void>) {
  const log = jest.fn();
  const deps = {
    queue: { fencedWrite: jest.fn(async () => undefined) },
    claims: { touch: jest.fn(async () => undefined), end: jest.fn(), release: jest.fn() },
    db: { $queryRaw: jest.fn(async () => [{ state: 'running' }]) },
    deadlines: { base: { QUEUE_HEARTBEAT_INTERVAL_S: 3600, STOP_GRACE_PERIOD_S: 3600, QUEUE_SUPERVISION_INTERVAL_S: 1 } },
    caps: {},
    inflight: new Set(),
    isStopping: () => false,
    log,
    exit: jest.fn(),
  } as unknown as ItemDeps;
  const entry = { module: { kind: 'unit', deadline: 3600, handle } } as unknown as HandlerEntry;
  const held = { itemId: 'item-1', kind: 'unit', retryCount: 0, data: { jobId: JOB, unitId: UNIT } } as unknown as HeldAttempt;
  return { deps, entry, held, log };
}

const events = (log: jest.Mock): Array<Record<string, unknown>> => log.mock.calls.map((c) => c[0] as Record<string, unknown>);

// A failing handler used to leave nothing in the log: the failure went to the database only, so the runbook's grep
// found nothing at 3am.
describe('what the worker logs when a unit fails (D-8)', () => {
  beforeEach(() => {
    jest.mocked(countDelivery).mockResolvedValue({ count: 1, dead: false });
  });

  it('logs the thrown error of a handler with its code', async () => {
    jest.mocked(recordFailure).mockResolvedValue({ count: 1, dead: false });
    const { deps, entry, held, log } = fixture(async () => {
      throw Object.assign(new Error('engine said no'), { code: 'engine_bad_output' });
    });
    await runItem(deps, entry, held);
    const failed = events(log).find((l) => l.event === 'handler_failed');
    expect(failed).toMatchObject({ itemId: 'item-1', kind: 'unit', jobId: JOB, unitId: UNIT, code: 'engine_bad_output' });
    expect(events(log).some((l) => l.event === 'unit_dead')).toBe(false);
  });

  it('uses handler_failed as the code of a thrown error that carries none', async () => {
    jest.mocked(recordFailure).mockResolvedValue({ count: 1, dead: false });
    const { deps, entry, held, log } = fixture(async () => {
      throw new Error('plain');
    });
    await runItem(deps, entry, held);
    expect(events(log).find((l) => l.event === 'handler_failed')).toMatchObject({ code: 'handler_failed' });
  });

  it('logs unit_dead with the reason when the failure that was just counted makes the unit dead', async () => {
    jest.mocked(recordFailure).mockResolvedValue({ count: 3, dead: true });
    const { deps, entry, held, log } = fixture(async () => {
      throw new Error('boom');
    });
    await runItem(deps, entry, held);
    expect(events(log).find((l) => l.event === 'unit_dead')).toMatchObject({ code: 'unit_dead', reason: 'handler_failed', jobId: JOB, unitId: UNIT });
  });

  it('logs unit_dead with the reason delivery_limit when the delivery count kills it before the handler runs', async () => {
    jest.mocked(countDelivery).mockResolvedValue({ count: 9, dead: true });
    const handle = jest.fn(async () => undefined);
    const { deps, entry, held, log } = fixture(handle);
    await runItem(deps, entry, held);
    expect(handle).not.toHaveBeenCalled();
    expect(events(log).find((l) => l.event === 'unit_dead')).toMatchObject({ code: 'unit_dead', reason: 'delivery_limit', unitId: UNIT });
  });

  it('logs nothing for a handler that succeeds', async () => {
    const { deps, entry, held, log } = fixture(async () => undefined);
    await runItem(deps, entry, held);
    expect(log).not.toHaveBeenCalled();
  });
});
