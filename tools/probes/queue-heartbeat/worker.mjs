import { urls, sleep, newBoss } from './db.mjs';

const ROLE = process.env.ROLE ?? 'worker';
const QUEUE = process.env.QUEUE;
const HANDLER_SECONDS = Number(process.env.HANDLER_SECONDS ?? 1);

if (!QUEUE) {
  console.error('QUEUE is required');
  process.exit(2);
}

const emit = (obj) => console.log(JSON.stringify(obj));

// The application role only works items; it never supervises.
const boss = newBoss(urls.app);
boss.on('error', (err) => console.error('boss error: ' + err.message));
await boss.start();

async function handler([job]) {
  emit({ ev: 'delivery', role: ROLE, id: job.id, attempt: job.retryCount });
  await sleep(HANDLER_SECONDS * 1000);
  emit({ ev: 'handler_done', role: ROLE, attempt: job.retryCount });
  return { by: ROLE };
}

await boss.work(QUEUE, { pollingIntervalSeconds: 0.5, includeMetadata: true }, handler);
emit({ ev: 'ready', role: ROLE });

// Any line on stdin means: stop and exit.
process.stdin.setEncoding('utf8');
process.stdin.once('data', async () => {
  try {
    await boss.stop({ graceful: false, wait: true });
  } catch (err) {
    console.error('stop failed: ' + err.message);
  }
  process.exit(0);
});
