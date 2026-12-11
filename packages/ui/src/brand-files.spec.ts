import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// The command of acceptance A5, run on the files git tracks plus the ones about to be added.
describe('company assets', () => {
  it('no tracked or untracked file is a logo, a wordmark or a font file of the company', () => {
    const listed = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: packageRoot, encoding: 'utf8' });
    expect(listed.status).toBe(0);
    const offending = listed.stdout
      .split('\n')
      .filter((path) => /wordmark/i.test(path) || /stark.*\.svg/i.test(path) || /stark.*\.woff/i.test(path));
    expect(offending).toEqual([]);
  });
});
