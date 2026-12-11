import { randomUUID } from 'node:crypto';
import { urls, sleep, line, newPool, newPrisma, newBoss, fromPrisma } from './db.mjs';

const SUBJECT = 'unit-1';
const txOptions = { timeout: 15000, maxWait: 10000 };
const pool = newPool(urls.migrator);
const prisma = await newPrisma(urls.app);
const boss = newBoss(urls.app);

async function jobCounts() {
  const { rows } = await pool.query(
    'select state, count(*)::int as n from pgboss.job where name = $1 group by state order by state',
    ['qt-tx']
  );
  const out = {};
  for (const r of rows) out[r.state] = r.n;
  return out;
}

async function totalJobs() {
  const byState = await jobCounts();
  return Object.values(byState).reduce((a, b) => a + b, 0);
}

async function ledgerList(subject) {
  const { rows } = await pool.query(
    'select event, attempt from ledger where subject = $1 order by id',
    [subject]
  );
  return rows.map((r) => `${r.event}@${r.attempt}`);
}

async function counts(label) {
  line(label, { jobs: await jobCounts(), ledger: await ledgerList(SUBJECT) });
}

function ledgerRow(jobId, subject, event, attempt) {
  return { jobId, subject, stage: 'translate', attempt, event };
}

async function sendAndReserve(tx) {
  const id = await boss.send('qt-tx', { subject: SUBJECT }, { db: fromPrisma(tx) });
  await tx.ledger.create({ data: ledgerRow(id, SUBJECT, 'reserved', 0) });
  return id;
}

async function rollsBack(work) {
  try {
    await prisma.$transaction(async (tx) => {
      await work(tx);
      throw new Error('rollback');
    }, txOptions);
  } catch (e) {
    if (e.message !== 'rollback') throw e;
  }
}

async function slowTransaction(subject, options) {
  const body = async (tx) => {
    await tx.ledger.create({ data: ledgerRow(randomUUID(), subject, 'reserved', 0) });
    await sleep(7000);
  };
  try {
    if (options) await prisma.$transaction(body, options);
    else await prisma.$transaction(body);
    return 'committed';
  } catch (e) {
    return `failed ${e.code}`;
  }
}

async function main() {
  await boss.start();

  await rollsBack((tx) => sendAndReserve(tx));
  await counts('T1 send and reserve, then roll back');

  await prisma.$transaction((tx) => sendAndReserve(tx), txOptions);
  await counts('T2 same, commit');

  const [job] = await boss.fetch('qt-tx', { includeMetadata: true });
  if (!job) throw new Error('no job fetched');
  const attempt = { id: job.id, retryCount: job.retryCount };
  const settle = async (tx, label) => {
    await tx.ledger.create({ data: ledgerRow(job.id, SUBJECT, 'settled', job.retryCount) });
    const res = await boss.complete('qt-tx', attempt, { ok: true }, { db: fromPrisma(tx) });
    if (label) line(label, res);
  };
  await rollsBack((tx) => settle(tx, 'T3 complete response inside the transaction'));
  await counts('T3 settle and complete, then roll back');

  await prisma.$transaction((tx) => settle(tx), txOptions);
  await counts('T4 same, commit');

  line('T5 default options, 7 s transaction', await slowTransaction('unit-2'));
  line('T5 timeout 15000 ms, 7 s transaction', await slowTransaction('unit-3', { timeout: 15000 }));
  line('T5 ledger rows unit-2', (await ledgerList('unit-2')).length);
  line('T5 ledger rows unit-3', (await ledgerList('unit-3')).length);

  const row = ledgerRow(randomUUID(), 'unit-4', 'reserved', 0);
  await prisma.ledger.create({ data: row });
  const before = await totalJobs();
  try {
    await prisma.$transaction(async (tx) => {
      await boss.send('qt-tx', { subject: 'unit-4' }, { db: fromPrisma(tx) });
      await tx.ledger.create({ data: row });
    }, txOptions);
    line('T6 error code', 'none');
  } catch (e) {
    line('T6 error code', e.code);
  }
  line('T6 jobs before and after', { before, after: await totalJobs() });
}

try {
  await main();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await boss.stop({ graceful: false, wait: true }).catch(() => {});
  await prisma.$disconnect().catch(() => {});
  await pool.end().catch(() => {});
}
process.exit(process.exitCode ?? 0);
