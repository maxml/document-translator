const fs = require('node:fs');
const path = require('node:path');

const lib = () => require('./index');
const slice = () => require('../../config/src/slices/storage');
const config = () => require('../../config/src');

const repoRoot = path.resolve(__dirname, '../../..');
const GIB = 1073741824;
const read = (rel: string): string => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const readStorage = (env: Record<string, string> = {}) => {
  const { readSlice, storageSlice } = config();
  return readSlice(storageSlice, env);
};
const floorOf = (total: number, env: Record<string, string> = {}) =>
  lib().effectiveFloor(total, lib().freeSpaceFloorOptions(readStorage(env)));

describe('the free-space floor default', () => {
  test('44 GiB free on a 468 GiB disk is above the default floor', () => {
    const total = 468 * GIB;
    const free = 44 * GIB;
    expect(free).toBeGreaterThanOrEqual(floorOf(total));
  });

  test('1 GiB free is under the default floor', () => {
    expect(1 * GIB).toBeLessThan(floorOf(468 * GIB));
  });

  test('the default is 2 GiB absolute with the percentage off, whatever the disk size', () => {
    expect(floorOf(468 * GIB)).toBe(2 * GIB);
    expect(floorOf(10 * 1024 * GIB)).toBe(2 * GIB);
    expect(lib().DEFAULT_FREE_FLOOR_BYTES).toBe(2 * GIB);
    expect(lib().DEFAULT_FREE_FLOOR_PERCENT).toBe(0);
  });

  test('a store cannot be built without the floor settings: there is no driver default', async () => {
    const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dt-floor-required-'));
    try {
      await expect(lib().createFileStore({ root })).rejects.toThrow(/freeSpaceFloorBytes/);
      await expect(lib().createFileStore({ root, freeSpaceFloorBytes: 0 })).rejects.toThrow(/freeSpaceFloorPercent/);
      expect(() => lib().effectiveFloor(468 * GIB, {})).toThrow();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('the configuration slice reads the same defaults the storage package declares', () => {
    expect(readStorage()).toMatchObject({
      STORAGE_FREE_FLOOR_BYTES: lib().DEFAULT_FREE_FLOOR_BYTES,
      STORAGE_FREE_FLOOR_PERCENT: lib().DEFAULT_FREE_FLOOR_PERCENT,
    });
    expect(slice().storageSlice.STORAGE_FREE_FLOOR_BYTES.local).toBe(String(lib().DEFAULT_FREE_FLOOR_BYTES));
  });

  test('a configured percentage is applied and the larger floor wins', () => {
    const total = 468 * GIB;
    const env = { STORAGE_FREE_FLOOR_PERCENT: '10' };
    expect(floorOf(total, env)).toBe(Math.ceil((total * 10) / 100));
    expect(44 * GIB).toBeLessThan(floorOf(total, env));
    expect(floorOf(total, { STORAGE_FREE_FLOOR_BYTES: String(10 * GIB), STORAGE_FREE_FLOOR_PERCENT: '10' })).toBe(
      Math.ceil((total * 10) / 100),
    );
    expect(floorOf(total, { STORAGE_FREE_FLOOR_BYTES: String(100 * GIB), STORAGE_FREE_FLOOR_PERCENT: '10' })).toBe(
      100 * GIB,
    );
    expect(floorOf(total, { STORAGE_FREE_FLOOR_BYTES: String(100 * GIB) })).toBe(100 * GIB);
  });

  test('the env names are kept', () => {
    expect(Object.keys(slice().storageSlice)).toEqual(
      expect.arrayContaining(['STORAGE_FREE_FLOOR_BYTES', 'STORAGE_FREE_FLOOR_PERCENT']),
    );
  });
});

describe('the API and the worker compute the floor from one function', () => {
  const callers = ['apps/api/src/jobs/compose-intake.ts', 'apps/worker/src/translate/deps.ts'];

  test.each(callers)('%s takes the floor settings from freeSpaceFloorOptions and reads no floor variable itself', (file) => {
    const text = read(file);
    expect(text).toMatch(/freeSpaceFloorOptions\(storage\)/);
    expect(text).toMatch(/import \{[^}]*freeSpaceFloorOptions[^}]*\} from '@document-translator\/storage'/);
    expect(text).not.toMatch(/STORAGE_FREE_FLOOR/);
    expect(text).not.toMatch(/freeSpaceFloor(Bytes|Percent):/);
  });

  test('no other source file outside the storage package builds floor settings from the variables', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!['node_modules', 'dist', 'e2e', 'testing'].includes(entry.name)) walk(rel);
        } else if (/\.ts$/.test(entry.name) && !/\.spec\.ts$|test-helpers/.test(entry.name)) {
          if (/STORAGE_FREE_FLOOR/.test(read(rel)) && !rel.startsWith('packages/config/') && !rel.startsWith('packages/storage/src/floor')) offenders.push(rel);
        }
      }
    };
    walk('apps');
    walk('packages');
    expect(offenders).toEqual([]);
  });

  test('the same environment gives the API and the worker the same floor settings', () => {
    const env = { STORAGE_FREE_FLOOR_BYTES: '5000', STORAGE_FREE_FLOOR_PERCENT: '3' };
    const fromApi = lib().freeSpaceFloorOptions(readStorage(env));
    const fromWorker = lib().freeSpaceFloorOptions(readStorage(env));
    expect(fromApi).toEqual({ freeSpaceFloorBytes: 5000, freeSpaceFloorPercent: 3 });
    expect(fromWorker).toEqual(fromApi);
  });
});
