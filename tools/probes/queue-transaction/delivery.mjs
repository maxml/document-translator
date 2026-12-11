import { urls, sleep, line, newPool, newBoss } from './db.mjs';

const QUEUE = 'qt-delivery';
const pool = newPool(urls.migrator);
const supervisor = newBoss(urls.migrator, { supervise: true, superviseIntervalSeconds: 1, monitorIntervalSeconds: 1 });
const w1 = newBoss(urls.app);
const w2 = newBoss(urls.app);

async function stopAll() {
  for (const b of [w1, w2, supervisor]) {
    await b.stop({ graceful: false, wait: true }).catch(() => {});
  }
  await pool.end().catch(() => {});
}

async function main() {
  await supervisor.start();
  await w1.start();
  await w2.start();

  let deliveries = 0;
  const id = await w1.send(QUEUE, { subject: 'unit-9' });
  const [job] = await w1.fetch(QUEUE, { includeMetadata: true });
  if (!job || job.id !== id) throw new Error('first delivery did not return the job');
  deliveries += 1;
  line('delivery 1', { worker: 'w1', attempt: job.retryCount });
  const t0 = Date.now();

  let job2 = null;
  while (!job2 && Date.now() - t0 < 60000) {
    await sleep(300);
    const [next] = await w2.fetch(QUEUE, { includeMetadata: true });
    if (next) job2 = next;
  }
  if (!job2) {
    line('delivery 2', 'none within 60 s');
    return 1;
  }
  deliveries += 1;
  line('delivery 2', { worker: 'w2', attempt: job2.retryCount, 'same item': job2.id === id });
  line('seconds until delivered again', ((Date.now() - t0) / 1000).toFixed(1));
  const res = await w2.complete(QUEUE, { id, retryCount: job2.retryCount }, { ok: true });
  line('complete affected', res.affected);

  const { rows } = await pool.query(
    "select state, retry_count from pgboss.job where name = 'qt-delivery' and id = $1",
    [id]
  );
  line('final state', rows[0]);
  line('deliveries', deliveries);
  line('completions', res.affected);
  return 0;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  console.error(e);
} finally {
  await stopAll();
}
process.exit(code);
