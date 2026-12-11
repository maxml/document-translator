// Stand-in for the worker that calls the supervisor. It starts a run, stores the pid and start time the
// supervisor returned (a file here, the database in the product), and then waits until it is killed.
// usage: node worker.mjs <container-id> <record-file>
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const [cid, recordFile] = process.argv.slice(2);
const reply = JSON.parse(
  execFileSync('docker', ['exec', cid, 'node', '/app/client.mjs', JSON.stringify({ op: 'start', child: 'sleeper', deadlineMs: 600_000 })], { encoding: 'utf8', timeout: 60_000 }),
);
writeFileSync(recordFile, JSON.stringify({ pid: reply.pid, startTime: reply.startTime }));
setInterval(() => {}, 1000);
