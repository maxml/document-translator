// Node entry for run-with-postgres.sh (runners that only accept node commands): forwards the arguments and the exit code.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./run-with-postgres.sh', import.meta.url));
const result = spawnSync('sh', [script, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
