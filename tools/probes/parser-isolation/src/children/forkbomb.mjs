// Starts sleeping processes until the process limit refuses. The limit is 64 for the whole service.
import { spawn } from 'node:child_process';

const started = [];
let stop = 'no limit hit after 300 processes';
await new Promise((resolve) => {
  const next = () => {
    if (started.length >= 300) return resolve();
    const p = spawn('sleep', ['30'], { stdio: 'ignore' });
    p.once('error', (e) => { stop = `refused with ${e.code}`; resolve(); });
    p.once('spawn', () => { started.push(p); setImmediate(next); });
  };
  next();
});
const count = started.length;
for (const p of started) p.kill('SIGKILL');
const contained = count < 300 && stop === 'refused with EAGAIN'; // only the process limit counts; ENOENT or another error proves nothing
console.log(JSON.stringify({ probe: 'fork-bomb', contained, detail: `${count} processes started, then ${stop}` }));
