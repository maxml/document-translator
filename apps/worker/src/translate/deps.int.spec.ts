import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { processThresholds } from '@document-translator/accepted-translation';
import { loadDeadlines } from '@document-translator/config';
import { buildTranslateDeps } from './deps';

// The accepted-translation check keeps its thresholds in the process. A worker that did not start them cannot judge
// the answer of a unit, so the building of the real dependencies has to start them.
describe('the real translation dependencies of the worker', () => {
  test('a fresh process cannot read the thresholds; building the dependencies starts them, and a bad value stops the start', async () => {
    expect(() => processThresholds()).toThrow(/thresholds were not started/);

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-worker-deps-'));
    const env = { STORAGE_UPLOAD_ROOT: path.join(root, 'uploads'), STORAGE_RESULT_ROOT: path.join(root, 'results') };
    const input = { db: {} as never, queue: {} as never, deadlines: loadDeadlines(env) };

    await expect(buildTranslateDeps({ ...input, env: { ...env, LENGTH_RATIO_FLOOR: '7' } })).rejects.toThrow(/LENGTH_RATIO_FLOOR/);

    const deps = await buildTranslateDeps({ ...input, env });
    expect(processThresholds().floor).toBe(0.6);
    expect(deps.resultStore).toBeDefined();
    expect(deps.resultStore).not.toBe(deps.store);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
