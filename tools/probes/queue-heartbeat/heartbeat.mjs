import { urls, sleep, line, newPool, newBoss } from './db.mjs';
import { Proc } from './procs.mjs';

const HEARTBEAT = process.env.HEARTBEAT ?? 'on';
if (HEARTBEAT !== 'on' && HEARTBEAT !== 'off') {
  console.error(`HEARTBEAT must be "on" or "off", got "${HEARTBEAT}"`);
  process.exit(2);
}

// Seconds of silence (or lifetime without heartbeat) before redelivery.
const WINDOW_S = 10;
const HANDLER_S = 3 * WINDOW_S;
const options = HEARTBEAT === 'on'
  ? { retryLimit: 3, retryDelay: 0, expireInSeconds: 600, heartbeatSeconds: WINDOW_S }
  : { retryLimit: 3, retryDelay: 0, expireInSeconds: WINDOW_S };
const workerFile = new URL('./worker.mjs', import.meta.url).pathname;

const procs = [];
let failed = false;

function startWorker(role, queue, handlerSeconds) {
  const proc = new Proc(workerFile, [], {
    ROLE: role,
    QUEUE: queue,
    HANDLER_SECONDS: String(handlerSeconds),
  });
  procs.push(proc);
  return proc;
}

const isEvent = (name) => (e) => e.ev === name;
const countEvents = (workers, name) =>
  workers.reduce((n, w) => n + w.events.filter(isEvent(name)).length, 0);

async function stopWorker(proc) {
  proc.send('stop');
  const done = await Promise.race([proc.exited.then(() => true), sleep(10000).then(() => false)]);
  if (!done) await proc.stop();
}

async function partLive(supervisor, admin) {
  const queue = 'qh-live';
  await supervisor.createQueue(queue, options);
  const w1 = startWorker('W1', queue, HANDLER_S);
  const w2 = startWorker('W2', queue, HANDLER_S);
  const workers = [w1, w2];
  await Promise.all(workers.map((w) => w.waitFor(isEvent('ready'), 30000)));
  const id = await supervisor.send(queue, { part: 'live' });
  await Promise.any(workers.map((w) => w.waitFor(isEvent('delivery'), 30000)));
  const t0 = Date.now();
  while (Date.now() - t0 < (HANDLER_S + 6) * 1000) await sleep(500);
  const count = countEvents(workers, 'delivery');
  const doneCount = countEvents(workers, 'handler_done');
  console.log('deliveries: ' + count);
  line('handlers finished', doneCount);
  const { rows } = await admin.query(
    'select state, retry_count from pgboss.job where name = $1 and id = $2::uuid',
    [queue, id],
  );
  line('item after the run', rows[0]);
  if (count !== 1) {
    console.error(`FAIL: the live handler was delivered ${count} times`);
    failed = true;
  }
  for (const w of workers) await stopWorker(w);
}

async function partKilled(supervisor) {
  const queue = 'qh-kill';
  await supervisor.createQueue(queue, options);
  const w3 = startWorker('W3', queue, 3600);
  await w3.waitFor(isEvent('ready'), 30000);
  await supervisor.send(queue, { part: 'kill' });
  await w3.waitFor(isEvent('delivery'), 30000);
  const w4 = startWorker('W4', queue, 1);
  await w4.waitFor(isEvent('ready'), 30000);
  const tKill = Date.now();
  await w3.signal('SIGKILL');
  await w3.exited;
  line('worker killed with', 'SIGKILL');
  try {
    const event = await w4.waitFor(isEvent('delivery'), 90000);
    line('delivered again to the second worker', { attempt: event.attempt });
    line('seconds until delivered again', ((Date.now() - tKill) / 1000).toFixed(1));
  } catch (err) {
    if (!String(err.message).includes('timeout waiting for event')) throw err;
    console.error('FAIL: the item was not delivered again within 90 seconds');
    failed = true;
  }
}

line('heartbeat', HEARTBEAT);
line('expiry window seconds', WINDOW_S);
line('handler seconds', HANDLER_S);
line('queue options', options);

const supervisor = newBoss(urls.migrator, {
  supervise: true,
  superviseIntervalSeconds: 1,
  monitorIntervalSeconds: 1,
});
const admin = newPool(urls.migrator);

try {
  await supervisor.start();
  await partLive(supervisor, admin);
  await partKilled(supervisor);
} catch (err) {
  console.error('error: ' + (err instanceof Error ? err.message : String(err)));
  failed = true;
} finally {
  for (const proc of procs) {
    try {
      await proc.stop();
    } catch (err) {
      console.error('stop failed: ' + err.message);
    }
  }
  try {
    await supervisor.stop({ graceful: false, wait: true });
  } catch (err) {
    console.error('supervisor stop failed: ' + err.message);
  }
  try {
    await admin.end();
  } catch (err) {
    console.error('pool end failed: ' + err.message);
  }
}
process.exit(failed ? 1 : 0);
