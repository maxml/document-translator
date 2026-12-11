import { randomUUID } from 'node:crypto';
import { line, newPrisma, urls } from './db.mjs';

const app = await newPrisma(urls.app);
const owner = await newPrisma(urls.migrator);
const jobId = randomUUID();

const shortMessage = (message) => String(message).replace(/\s+/g, ' ').slice(0, 80);
let refused = 0;

await app.ledger.create({
  data: { jobId, subject: 'unit-r', stage: 'translate', attempt: 0, event: 'reserved' },
});
line('app role INSERT', 'ok');
const rows = await app.ledger.findMany({ where: { jobId } });
line('app role SELECT', rows.length + ' row');
if (rows.length !== 1 || rows[0].event !== 'reserved') {
  process.exitCode = 1;
}

try {
  await app.$executeRawUnsafe("update ledger set event = 'settled' where job_id = $1::uuid", jobId);
  line('NOT REFUSED UPDATE', 'the statement ran');
  process.exitCode = 1;
} catch (e) {
  refused += 1;
  line('refused UPDATE', 'code ' + (e.meta?.code ?? e.code) + ': ' + shortMessage(e.message));
}

try {
  await app.$executeRawUnsafe('delete from ledger where job_id = $1::uuid', jobId);
  line('NOT REFUSED DELETE', 'the statement ran');
  process.exitCode = 1;
} catch (e) {
  refused += 1;
  line('refused DELETE', 'code ' + (e.meta?.code ?? e.code) + ': ' + shortMessage(e.message));
}

try {
  await app.$executeRawUnsafe('truncate table ledger');
  line('NOT REFUSED TRUNCATE', 'the statement ran');
  process.exitCode = 1;
} catch (e) {
  refused += 1;
  line('refused TRUNCATE', 'code ' + (e.meta?.code ?? e.code) + ': ' + shortMessage(e.message));
}
line('refusals', refused);

const intact = await app.ledger.findMany({ where: { jobId } });
line('row after the refusals', { event: intact[0]?.event, rows: intact.length });
if (intact.length !== 1 || intact[0].event !== 'reserved' || refused !== 3) {
  process.exitCode = 1;
}

const privilegeRows = await owner.$queryRawUnsafe("select p as privilege, has_table_privilege('probe_app', 'public.ledger', p) as granted from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p");
const privileges = Object.fromEntries(privilegeRows.map(({ privilege, granted }) => [privilege, granted]));
line('application role privileges on ledger', privileges);
const privilegeNames = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const privilegesMatch = privilegeNames.every((name) => privileges[name] === (name === 'SELECT' || name === 'INSERT'));
if (!privilegesMatch) {
  process.exitCode = 1;
}

const ownerJobId = randomUUID();
await owner.ledger.create({
  data: { jobId: ownerJobId, subject: 'unit-o', stage: 'translate', attempt: 0, event: 'reserved' },
});
const updated = await owner.$executeRawUnsafe("update ledger set event = 'failed' where job_id = $1::uuid", ownerJobId);
line('owner UPDATE', 'succeeded, ' + updated + ' row');
const deleted = await owner.$executeRawUnsafe('delete from ledger where job_id = $1::uuid', ownerJobId);
line('owner DELETE', 'succeeded, ' + deleted + ' row');
line('append-only holds for', 'the application role only; the migrator role is not constrained by the grants');
if (updated !== 1 || deleted !== 1) {
  process.exitCode = 1;
}

try {
  await app.ledger.create({
    data: { jobId, subject: 'unit-r', stage: 'translate', attempt: 0, event: 'reserved' },
  });
  line('same call and event twice', 'NOT DUPLICATE');
  process.exitCode = 1;
} catch (e) {
  line('same call and event twice', e.code);
  if (e.code !== 'P2002') {
    process.exitCode = 1;
  }
}
await app.ledger.create({
  data: { jobId, subject: 'unit-r', stage: 'translate', attempt: 1, event: 'reserved' },
});
line('same call at the next attempt', 'inserted');
await Promise.all([app.$disconnect(), owner.$disconnect()]);
