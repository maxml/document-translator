// The result store the download route reads is built from the same configured floor as every other store: a store
// without it cannot be constructed, and a configured floor reaches it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { newStorageKey } from '@document-translator/storage';
import { JobsModule } from './jobs.module';
import { RESULT_STORE } from './tokens';

type Provider = { provide: unknown; useFactory: () => () => Promise<{ put: (...args: unknown[]) => Promise<unknown> }> };

describe('RESULT_STORE of the jobs module', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  test('is built with the configured floor: STORAGE_FREE_FLOOR_PERCENT=100 refuses a put with storage_full', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-result-floor-'));
    try {
      process.env.STORAGE_RESULT_ROOT = path.join(root, 'results');
      process.env.STORAGE_FREE_FLOOR_PERCENT = '100';
      const providers = Reflect.getMetadata('providers', JobsModule) as Provider[];
      const provider = providers.find((p) => p.provide === RESULT_STORE)!;
      const store = await provider.useFactory()();
      await expect(store.put(newStorageKey(), Readable.from([Buffer.from('x')]), { declaredSize: 1 })).rejects.toMatchObject({ code: 'storage_full' });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
