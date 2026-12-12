import { parse } from 'yaml';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '../../..');
const slice = () => require('../../config/src/slices/storage');
const shared = () => require('@document-translator/shared-types');
const cfg = () => require('../../config/src/slices/slice');

const SLICE_FILE = 'packages/config/src/slices/storage.ts';
const README = 'packages/storage/README.md';
const CATALOGUE = 'packages/shared-types/src/errors/storage.messages.json';
const VARIABLES = [
  'STORAGE_DRIVER',
  'STORAGE_FREE_FLOOR_BYTES',
  'STORAGE_FREE_FLOOR_PERCENT',
  'STORAGE_RESULT_ROOT',
  'STORAGE_UPLOAD_ROOT',
];

const read = (rel: string): string => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const thrown = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
};

const readStorage = (env: Record<string, string>): any =>
  cfg().readSlice(slice().storageSlice, env);

const expectRefused = (env: Record<string, string>, name: string): void => {
  const error = thrown(() => readStorage(env));
  expect(error).toBeDefined();
  expect(String(error.message)).toContain(name);
};

describe('the storage slice and the README state no replication and name the driver setting, the catalogue has its four codes and the volumes file holds the two file store volumes', () => {
  test('grep prints both paths', () => {
    const result = spawnSync(
      'grep',
      ['-l', '-i', 'no replication', SLICE_FILE, README],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    const lines = String(result.stdout)
      .split('\n')
      .filter((line: string) => line.length > 0);
    expect(lines).toEqual([SLICE_FILE, README]);
  });

  test('the README names the driver setting and one host', () => {
    const text = read(README);
    expect(text).toContain('STORAGE_DRIVER');
    expect(text).toMatch(/one host/i);
    expect(text).toMatch(/no replication/i);
    expect(text.length).toBeGreaterThan(300);
  });

  test('the slice names the same setting and states the trade-off in a variable comment or the file text', () => {
    const { storageSlice } = slice();
    expect(Object.keys(storageSlice).sort()).toEqual(VARIABLES);
    const comment = storageSlice.STORAGE_DRIVER.comment;
    expect(typeof comment).toBe('string');
    expect(comment.length).toBeGreaterThan(0);
    expect(comment).toContain('volume');
  });

  test('the slice reads with the local values', () => {
    expect(readStorage({})).toEqual({
      STORAGE_DRIVER: 'volume',
      STORAGE_FREE_FLOOR_BYTES: 1073741824,
      STORAGE_FREE_FLOOR_PERCENT: 10,
      STORAGE_UPLOAD_ROOT: '/data/uploads',
      STORAGE_RESULT_ROOT: '/data/results',
    });
  });

  test.each([['s3'], [' volume'], ['VOLUME'], ['volume,s3']])(
    'a driver other than volume is refused naming the variable: %j',
    (value: string) => {
      expectRefused({ STORAGE_DRIVER: value }, 'STORAGE_DRIVER');
    },
  );

  test('an empty driver value falls back to the local value volume', () => {
    expect(readStorage({ STORAGE_DRIVER: '' }).STORAGE_DRIVER).toBe('volume');
  });

  test('the driver value volume is accepted', () => {
    expect(readStorage({ STORAGE_DRIVER: 'volume' }).STORAGE_DRIVER).toBe('volume');
  });

  test.each([
    ['STORAGE_FREE_FLOOR_BYTES', '0'],
    ['STORAGE_FREE_FLOOR_BYTES', '-1'],
    ['STORAGE_FREE_FLOOR_BYTES', '1.5'],
    ['STORAGE_FREE_FLOOR_BYTES', 'abc'],
    ['STORAGE_FREE_FLOOR_PERCENT', '-1'],
    ['STORAGE_FREE_FLOOR_PERCENT', '101'],
    ['STORAGE_FREE_FLOOR_PERCENT', '10.5'],
    ['STORAGE_FREE_FLOOR_PERCENT', 'x'],
  ])('bad numbers are refused: %s=%j', (name: string, value: string) => {
    expectRefused({ [name]: value }, name);
  });

  test.each([
    ['STORAGE_FREE_FLOOR_BYTES', '1', 1],
    ['STORAGE_FREE_FLOOR_PERCENT', '0', 0],
    ['STORAGE_FREE_FLOOR_PERCENT', '100', 100],
  ])('good numbers are accepted: %s=%j', (name: string, value: string, expected: number) => {
    expect(readStorage({ [name]: value })[name]).toBe(expected);
  });

  test.each(VARIABLES)('the slice file declares %s with a comment', (name: string) => {
    const text = read(SLICE_FILE);
    expect(text).toContain(name);
    const variable = slice().storageSlice[name];
    expect(typeof variable.comment).toBe('string');
    expect(variable.comment.trim().length).toBeGreaterThan(0);
  });

  test('the catalogue file has exactly the four codes, each in the message and next step form', () => {
    const catalogue = JSON.parse(read(CATALOGUE));
    expect(Object.keys(catalogue).sort()).toEqual([
      'invalid_storage_key',
      'storage_full',
      'storage_not_found',
      'storage_write_failed',
    ]);
    const messages: string[] = [];
    for (const code of Object.keys(catalogue)) {
      const entry = catalogue[code];
      expect(Object.keys(entry).sort()).toEqual(['message', 'next_step']);
      expect(typeof entry.message).toBe('string');
      expect(entry.message.trim().length).toBeGreaterThan(0);
      expect(typeof entry.next_step).toBe('string');
      expect(entry.next_step.trim().length).toBeGreaterThan(0);
      messages.push(entry.message);
    }
    expect(new Set(messages).size).toBe(4);
  });

  test('the code list follows the catalogue order', () => {
    expect(shared().STORAGE_ERROR_CODES).toEqual([
      'storage_full',
      'invalid_storage_key',
      'storage_not_found',
      'storage_write_failed',
    ]);
  });

  test.each(['storage_full', 'invalid_storage_key', 'storage_not_found', 'storage_write_failed'])(
    'the readers return the catalogue text for %s',
    (code: string) => {
      const catalogue = JSON.parse(read(CATALOGUE));
      const api = shared();
      expect(api.storageErrorMessage(code)).toBe(catalogue[code].message);
      expect(api.storageErrorNextStep(code)).toBe(catalogue[code].next_step);
    },
  );

  test('the volumes file holds only a volumes section', () => {
    const doc = parse(read('compose/volumes.yml'));
    const keys = Object.keys(doc).sort();
    expect([['volumes'], ['name', 'volumes']]).toContainEqual(keys);
    expect(Object.keys(doc.volumes).sort()).toEqual(['produced_files', 'uploaded_files']);
  });

  test.each(['uploaded_files', 'produced_files'])(
    'the volume %s is a plain local volume',
    (name: string) => {
      const doc = parse(read('compose/volumes.yml'));
      const value = doc.volumes[name];
      expect(value === null || typeof value === 'object').toBe(true);
      if (value !== null) {
        expect(Object.keys(value)).not.toContain('external');
        if ('driver' in value) {
          expect(value.driver).toBe('local');
        }
      }
    },
  );

  test('the root compose file includes the volumes fragment and no other fragment declares these volumes', () => {
    expect(read('docker-compose.yml')).toContain('compose/volumes.yml');
    const declared = Object.keys((parse(read('compose/volumes.yml')) || {}).volumes || {}).sort();
    expect(declared).toEqual(['produced_files', 'uploaded_files']);
    const dir = path.join(repoRoot, 'compose');
    const others = fs
      .readdirSync(dir)
      .filter((file: string) => /\.ya?ml$/.test(file) && file !== 'volumes.yml');
    for (const file of others) {
      const doc = parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const names = Object.keys((doc && doc.volumes) || {});
      expect(names).not.toContain('uploaded_files');
      expect(names).not.toContain('produced_files');
    }
  });

  test('the image prepares the mount directories for a non-root user', () => {
    const text = read('packages/storage/Dockerfile').replace(/\\\r?\n/g, ' ');
    const lines = text.split(/\r?\n/);
    const users = lines
      .map((line: string) => /^\s*USER\s+(\S+)/i.exec(line))
      .filter((match: RegExpExecArray | null) => match !== null)
      .map((match: RegExpExecArray) => match[1]);
    expect(users.length).toBeGreaterThan(0);
    expect(users[users.length - 1]).toMatch(/^10001(:10001)?$/);
    const chownLines = lines.filter((line: string) => line.includes('chown'));
    expect(chownLines.length).toBeGreaterThan(0);
    expect(chownLines.some((line: string) => line.includes('10001'))).toBe(true);
    for (const dir of ['/data/uploads', '/data/results']) {
      const handled = lines.filter(
        (line: string) => line.includes(dir) && (line.includes('chown') || line.includes('mkdir')),
      );
      expect(handled.length).toBeGreaterThan(0);
    }
  });
});
