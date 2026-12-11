import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// K1-5, rewritten by the test author in fix round 1 (spec k-fix1.md F3). The reviewer's
// original asserted "files in the integration run <= maxWorkers", which holds only if the
// run is split; the spec instead removes the dependency itself: the isolation pairs run
// inside one test file with an in-process barrier, so no file waits for a peer file in
// another worker whatever Jest's scheduling and worker count are. The original's premise
// (a/b pair files exist) is gone by design, so its precondition could never hold again;
// that is the test error being fixed here, not a weakening of the property:
// "no integration file can fail because Jest queued its peer file elsewhere".
//
// Choke points: the file list of the integration run, and the barrier module every
// isolation scenario uses.

const srcDir = __dirname;
const supportDir = join(__dirname, 'test-support');

function code(path: string): string {
  // Comments carry words like "worker"; the property is about code, so drop them.
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('K1-5:no isolation test depends on a peer file or a worker', () => {
  const integrationFiles = readdirSync(srcDir).filter((f) => /\.integration\.test\.ts$/.test(f));

  it('precondition: the isolation scenarios live in one file of the integration run', () => {
    expect(integrationFiles).toContain('isolation.integration.test.ts');
    expect(existsSync(join(supportDir, 'isolation.ts'))).toBe(true);
    expect(existsSync(join(supportDir, 'barrier.ts'))).toBe(true);
  });

  it('there is no a/b pair of files that must be scheduled in different workers', () => {
    expect(integrationFiles.filter((f) => /-(a|b)\.integration\.test\.ts$/.test(f))).toEqual([]);
  });

  it('the barrier is in-process: no file system, no parent pid, no worker id', () => {
    const barrier = code(join(supportDir, 'barrier.ts'));
    expect(barrier).not.toMatch(/node:fs|node:os|process\.ppid|JEST_WORKER_ID/);
  });

  it('the isolation scenarios do not read the worker id or the parent pid either', () => {
    const scenarios = code(join(supportDir, 'isolation.ts'));
    expect(scenarios).not.toMatch(/process\.ppid|JEST_WORKER_ID|node:fs/);
  });
});
