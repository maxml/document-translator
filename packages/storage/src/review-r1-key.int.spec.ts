import { makeRoot, removeRoots, roomyOptions, walkFiles } from '../testing';
import { Readable } from 'node:stream';

const lib = () => require('./index');

const VALID = '0123456789abcdef0123456789abcdef';

function forgedWithValidValue(): any {
  const key = Object.create(lib().StorageKey.prototype);
  Object.defineProperty(key, 'value', { value: VALID });
  return key;
}

function forgedWithGetter(): any {
  // Valid on the first read (the check), another name on every later read (the use).
  let reads = 0;
  const key = Object.create(lib().StorageKey.prototype);
  Object.defineProperty(key, 'value', {
    get: () => {
      reads += 1;
      return reads === 1 ? VALID : 'stolen-name.txt';
    },
  });
  return key;
}

describe('review r1: a driver call accepts only a key the StorageKey constructor built', () => {
  afterAll(async () => {
    await removeRoots();
  });

  test.each([
    ['forged instance with a valid value', forgedWithValidValue],
    ['forged instance whose value changes after the check', forgedWithGetter],
  ])('put of a %s is refused with invalid_storage_key and writes nothing', async (_label: string, make: () => any) => {
    const root = await makeRoot();
    const store = await lib().createFileStore(roomyOptions(root));
    let error: any;
    try {
      await store.put(make(), Readable.from([Buffer.from('payload')]));
    } catch (caught) {
      error = caught;
    }
    const files = (await walkFiles(root)).filter((file) => !file.startsWith('.nest-storage/'));
    expect(files).toEqual([]);
    expect(error?.code).toBe('invalid_storage_key');
  });
});
