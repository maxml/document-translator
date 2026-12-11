import { urls, line, newPool, newBoss } from './db.mjs';

const QUEUE = 'qt-ladder';
const admin = newPool(urls.migrator);

const rungs = [
  { name: 'no grants on schema pgboss', sql: null },
  { name: 'usage on schema', sql: 'grant usage on schema pgboss to probe_app' },
  { name: 'plus select on tables', sql: 'grant select on all tables in schema pgboss to probe_app' },
  { name: 'plus insert and update on tables', sql: 'grant insert, update on all tables in schema pgboss to probe_app' },
  { name: 'plus delete on tables', sql: 'grant delete on all tables in schema pgboss to probe_app' },
];

function denied(err) {
  const text = String((err && err.message) || err).replace(/\s+/g, ' ');
  return 'denied(' + text.slice(0, 60) + ')';
}

async function stopQuietly(boss) {
  try {
    if (boss) await boss.stop({ graceful: false, wait: true });
  } catch {
    // errors are ignored on purpose
  }
}

function expectAffected(res) {
  if (!res || res.affected !== 1) {
    throw new Error('affected=' + (res && res.affected));
  }
}

async function probe(rung) {
  const results = {};
  const ctx = {};
  let boss = null;
  const step = async (op, needsJob, fn) => {
    if (needsJob && !ctx.job) {
      results[op] = 'skipped';
      return;
    }
    try {
      await fn();
      results[op] = 'ok';
    } catch (err) {
      results[op] = denied(err);
    }
  };
  await step('start', false, async () => {
    boss = newBoss(urls.app);
    await boss.start();
  });
  await step('send', false, async () => {
    const id = await boss.send(QUEUE, { rung });
    if (!id) throw new Error('no job id returned');
  });
  await step('fetch', false, async () => {
    const [job] = await boss.fetch(QUEUE);
    if (!job) throw new Error('no job returned');
    ctx.job = job;
  });
  await step('touch', true, async () => {
    expectAffected(await boss.touch(QUEUE, ctx.job.id));
  });
  await step('complete', true, async () => {
    expectAffected(await boss.complete(QUEUE, ctx.job.id));
  });
  await step('fail', false, async () => {
    const id = await boss.send(QUEUE, { rung, again: true });
    if (!id) throw new Error('no job id returned');
    const [job] = await boss.fetch(QUEUE);
    if (!job) throw new Error('no job returned');
    expectAffected(await boss.fail(QUEUE, job.id));
  });
  await stopQuietly(boss);
  return results;
}

const ops = ['start', 'send', 'fetch', 'touch', 'complete', 'fail'];

async function main() {
  await admin.query('revoke all on all tables in schema pgboss from probe_app');
  await admin.query('revoke usage on schema pgboss from probe_app');
  let first = -1;
  for (let n = 0; n < rungs.length; n++) {
    const rung = rungs[n];
    if (rung.sql) await admin.query(rung.sql);
    try {
      await admin.query('delete from pgboss.job where name = $1', [QUEUE]);
    } catch (err) {
      console.error('cleanup failed: ' + err.message);
      process.exit(1);
    }
    const results = await probe(n);
    line('rung ' + n + ' (' + rung.name + ')', ops.map((op) => op + '=' + results[op]).join(' '));
    if (first < 0 && ops.every((op) => results[op] === 'ok')) first = n;
  }
  if (first >= 0) {
    line('first rung where every operation is ok', first + ' (' + rungs[first].name + ')');
  } else {
    line('first rung where every operation is ok', 'none');
    process.exitCode = 1;
  }
  const create = await admin.query("select has_schema_privilege('probe_app', 'pgboss', 'CREATE') as v");
  line('application role CREATE on schema pgboss', create.rows[0].v);
  const exec = await admin.query("select has_function_privilege('probe_app', 'pgboss.job_now()', 'EXECUTE') as v");
  line('application role EXECUTE on pgboss.job_now()', exec.rows[0].v);
  let migration;
  let boss = null;
  try {
    boss = newBoss(urls.app, { migrate: true });
    await boss.start();
    migration = 'ok';
  } catch (err) {
    migration = denied(err);
  }
  await stopQuietly(boss);
  line('start as application role with migration on', migration);
}

main()
  .catch((err) => {
    console.error('ladder failed: ' + err.message);
    process.exitCode = 1;
  })
  .finally(() => admin.end());
