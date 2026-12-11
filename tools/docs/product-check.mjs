// Runs every document check of this directory; `pnpm run check:product` discovers this file.
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const index = process.argv.indexOf('--root');
const root = resolve(index > -1 && process.argv[index + 1] ? process.argv[index + 1] : process.cwd());
const commands = [['check.mjs'], ['tech-stack.mjs', '--check'], ['contracts.mjs', '--check'], ['overview.mjs', '--check']];

let failed = false;
for (const [script, ...flags] of commands) {
  const result = spawnSync(process.execPath, [join(here, script), ...flags, '--root', root], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed = true;
    console.error(`docs: ${script} ${flags.join(' ')}`.trimEnd() + ` exited ${result.status}`);
    process.stderr.write(result.stderr);
  }
}
process.exitCode = failed ? 1 : 0;
