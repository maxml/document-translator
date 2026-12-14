import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

// Hostile review of PR #40: the API and the worker must give BOTH their stores the configured floor, observed through
// behaviour (a put), not through a regex over the source.

const captured: Array<{ who: string; options: Record<string, unknown> }> = [];
let who = 'none';
jest.mock('@document-translator/storage', () => {
  const actual = jest.requireActual('@document-translator/storage');
  return {
    ...actual,
    createFileStore: jest.fn(async (options: Record<string, unknown>) => {
      captured.push({ who, options });
      return actual.createFileStore(options);
    }),
  };
});
// The API composition root, with everything but the stores stubbed.
jest.mock('@document-translator/db', () => ({ createDbClient: () => ({ $disconnect: async () => undefined }) }));
jest.mock('@document-translator/plans', () => ({ createPlans: () => ({ close: async () => undefined }) }));
jest.mock('@document-translator/queue', () => ({ createQueue: () => ({ start: async () => undefined, stop: async () => undefined }) }));
jest.mock('../../../api/src/jobs/real-intake', () => ({ createIntakePort: () => ({}) }));

import { buildTranslateDeps } from './deps';
import { loadDeadlines } from '@document-translator/config';
import { newStorageKey } from '@document-translator/storage';
// eslint-disable-next-line @nx/enforce-module-boundaries
import { composeIntake } from '../../../api/src/jobs/compose-intake';

const baseEnv = (root: string) => ({
  STORAGE_UPLOAD_ROOT: path.join(root, 'uploads'),
  STORAGE_RESULT_ROOT: path.join(root, 'results'),
  LENGTH_RATIO_MIN_INPUT_CHARS: '40',
  LENGTH_RATIO_FLOOR: '0.6',
  LENGTH_RATIO_CEILING: '1.6',
  LOW_CONFIDENCE_SHARE: '0.2',
});

describe('hostile: the configured floor reaches every store of the worker', () => {
  test('STORAGE_FREE_FLOOR_PERCENT=100 refuses a one-byte put on the upload AND the result store', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-review-floor-'));
    const env = { ...baseEnv(root), STORAGE_FREE_FLOOR_PERCENT: '100' };
    const deps = await buildTranslateDeps({ db: {} as never, queue: {} as never, deadlines: loadDeadlines(env), env });
    const one = () => Readable.from([Buffer.from('x')]);
    await expect(deps.store.put(newStorageKey(), one(), { declaredSize: 1 })).rejects.toMatchObject({ code: 'storage_full' });
    await expect(deps.resultStore.put(newStorageKey(), one(), { declaredSize: 1 })).rejects.toMatchObject({ code: 'storage_full' });
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('hostile: the API and the worker pass the same floor options to every store for one environment', () => {
  test('four stores, one floor', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-review-floor-'));
    const env = { ...baseEnv(root), STORAGE_FREE_FLOOR_BYTES: '5000', STORAGE_FREE_FLOOR_PERCENT: '3' };
    captured.length = 0;
    who = 'worker';
    await buildTranslateDeps({ db: {} as never, queue: {} as never, deadlines: loadDeadlines(env), env });
    who = 'api';
    const composed = await composeIntake('postgres://unused', env);
    await composed.close();
    const floorsOf = (o: Record<string, unknown>) => ({ bytes: o.freeSpaceFloorBytes, percent: o.freeSpaceFloorPercent });
    expect(captured.map((c) => c.who)).toEqual(['worker', 'worker', 'api', 'api']);
    for (const c of captured) expect(floorsOf(c.options)).toEqual({ bytes: 5000, percent: 3 });
    fs.rmSync(root, { recursive: true, force: true });
  });
});
