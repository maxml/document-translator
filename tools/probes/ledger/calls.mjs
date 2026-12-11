import { createHash, randomUUID } from 'node:crypto';
import { line, newPrisma, urls } from './db.mjs';

const service = { calls: 0 };

function externalCall(request) {
  service.calls += 1;
  return { text: 'translated:' + request };
}

// The view exposes reservations without a terminal ledger event.
async function openCalls(jobId, subject, stage) {
  const rows = await app.$queryRawUnsafe(
    'select attempt from ledger_open_reservations where job_id = $1::uuid and subject = $2 and stage = $3 order by attempt',
    jobId,
    subject,
    stage,
  );
  return rows.map((row) => row.attempt);
}

async function runAttempt({ jobId, subject, stage, attempt, request, policy, crashAfterCall }) {
  const hash = createHash('sha256').update(`${stage}:${request}`).digest('hex');
  const memo = await app.memo.findUnique({ where: { requestHash: hash } });
  if (memo) return 'memo hit';

  const earlier = (await openCalls(jobId, subject, stage)).filter((a) => a < attempt);
  if (earlier.length > 0 && policy === 'skip-and-flag') {
    await app.ledger.create({
      data: { jobId, subject, stage, attempt, event: 'unknown', detail: { earlier } },
    });
    return 'outcome unknown, not called again';
  }

  // Commit the reservation before invoking the external service.
  await app.ledger.create({
    data: { jobId, subject, stage, attempt, event: 'reserved' },
  });
  const result = externalCall(request);
  if (crashAfterCall) return 'crashed after the call';

  // Settlement and memo publication succeed or fail together.
  await app.$transaction(async (tx) => {
    await tx.ledger.create({
      data: { jobId, subject, stage, attempt, event: 'settled', detail: { text: result.text } },
    });
    await tx.memo.create({
      data: { requestHash: hash, stage, result },
    });
  });
  return 'settled';
}

function check(name, condition, expected, actual) {
  if (!condition) {
    line('MISMATCH ' + name, { expected, actual });
    process.exitCode = 1;
  }
}

const app = await newPrisma(urls.app);

const subject1 = 'case-one';
const job1 = randomUUID();
const before1 = service.calls;
const outcome1 = await runAttempt({
  jobId: job1, subject: subject1, stage: 'translate', attempt: 1,
  request: 'request for case one', policy: 'call-again', crashAfterCall: false,
});
const calls1 = service.calls - before1;
const open1 = await openCalls(job1, subject1, 'translate');
line(
  'C1 crash before anything was recorded, then a retry',
  { outcome: outcome1, 'external calls': calls1, 'open reservations': open1 },
);
check('C1', outcome1 === 'settled' && calls1 === 1 && JSON.stringify(open1) === '[]',
  { outcome: 'settled', calls: 1, open: [] }, { outcome: outcome1, calls: calls1, open: open1 });

const subject2 = 'case-two';
const job2 = randomUUID();
const request2 = 'request for case two';
const before2 = service.calls;
const first2 = await runAttempt({
  jobId: job2, subject: subject2, stage: 'translate', attempt: 0,
  request: request2, policy: 'call-again', crashAfterCall: true,
});
const retry2 = await runAttempt({
  jobId: job2, subject: subject2, stage: 'translate', attempt: 1,
  request: request2, policy: 'call-again', crashAfterCall: false,
});
const calls2 = service.calls - before2;
const open2 = await openCalls(job2, subject2, 'translate');
line(
  'C2 crash after the external call, retry calls again',
  { outcome: retry2, 'first attempt': first2, 'external calls': calls2, 'open reservations': open2 },
);
check('C2', first2 === 'crashed after the call' && retry2 === 'settled' &&
  calls2 === 2 && JSON.stringify(open2) === '[0]',
  { first: 'crashed after the call', retry: 'settled', calls: 2, open: [0] },
  { first: first2, retry: retry2, calls: calls2, open: open2 });

const subject3 = 'case-three';
const job3 = randomUUID();
const request3 = 'request for case three';
const before3 = service.calls;
const first3 = await runAttempt({
  jobId: job3, subject: subject3, stage: 'translate', attempt: 0,
  request: request3, policy: 'call-again', crashAfterCall: true,
});
const retry3 = await runAttempt({
  jobId: job3, subject: subject3, stage: 'translate', attempt: 1,
  request: request3, policy: 'skip-and-flag', crashAfterCall: false,
});
const calls3 = service.calls - before3;
const open3 = await openCalls(job3, subject3, 'translate');
line(
  'C3 crash after the external call, retry flags the call',
  { outcome: retry3, 'retry outcome': retry3, 'external calls': calls3, 'open reservations': open3 },
);
check('C3', first3 === 'crashed after the call' &&
  retry3 === 'outcome unknown, not called again' && calls3 === 1 &&
  JSON.stringify(open3) === '[0]',
  { first: 'crashed after the call', retry: 'outcome unknown, not called again', calls: 1, open: [0] },
  { first: first3, retry: retry3, calls: calls3, open: open3 });

const subject4 = 'case-four';
const job4 = randomUUID();
const request4 = 'request shared for case four';
const before4 = service.calls;
const first4 = await runAttempt({
  jobId: job4, subject: subject4, stage: 'translate', attempt: 0,
  request: request4, policy: 'call-again', crashAfterCall: false,
});
const secondJob = randomUUID();
const second4 = await runAttempt({
  jobId: secondJob, subject: 'case-four-retry', stage: 'translate', attempt: 0,
  request: request4, policy: 'call-again', crashAfterCall: false,
});
const pairCalls = service.calls - before4;
const secondCalls = second4 === 'memo hit' ? 0 : 1;
const open4 = await openCalls(secondJob, 'case-four-retry', 'translate');
line(
  'C4 the same request again after it settled',
  { outcome: second4, 'first outcome': first4, 'external calls': pairCalls, 'open reservations': open4 },
);
line('external calls (pair)', pairCalls);
check('C4', first4 === 'settled' && second4 === 'memo hit' &&
  pairCalls === 1 && secondCalls === 0 && JSON.stringify(open4) === '[]',
  { first: 'settled', second: 'memo hit', pairCalls: 1, secondCalls: 0, open: [] },
  { first: first4, second: second4, pairCalls, secondCalls, open: open4 });

const totalRows = await app.$queryRawUnsafe('select count(*)::int as n from ledger_open_reservations');
line('open reservations in the view, whole database (includes two rows left by the roles step)', totalRows[0].n);
line('external calls, all cases', service.calls);
await app.$disconnect();
