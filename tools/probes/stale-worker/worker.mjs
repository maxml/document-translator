import { FULL } from './parts.mjs';
import { newBoss, newPrisma, sleep, urls } from './db.mjs';
import { fencedComplete, fencedTx } from './fence.mjs';

const role = process.env.ROLE;
const queue = process.env.QUEUE;
const subject = process.env.SUBJECT;
const parts = JSON.parse(process.env.PARTS ?? JSON.stringify(FULL));
const pausePoint = process.env.PAUSE ?? 'none';
const mode = process.env.MODE ?? 'handler';
const fetchWindow = Number(process.env.FETCH_WINDOW_S ?? 60);

let prisma;
let boss;

function emit(event) {
  console.log(JSON.stringify(event));
}

async function pause(point) {
  if (pausePoint !== point) return;
  emit({ ev: 'paused', role, point });
  await new Promise((resolve) => {
    process.stdin.once('data', resolve);
    process.stdin.resume();
  });
}

async function run() {
  try {
    prisma = await newPrisma(urls.app);
    boss = newBoss(urls.app);
    await boss.start();
    const deadline = Date.now() + fetchWindow * 1000;
    let job;
    while (Date.now() <= deadline) {
      const [next] = await boss.fetch(queue, { includeMetadata: true });
      if (next) { job = next; break; }
      if (Date.now() >= deadline) break;
      await sleep(300);
    }
    if (!job) {
      emit({ ev: 'no_job', role });
      emit({ ev: 'result', role, ok: false });
      return;
    }
    const attempt = job.retryCount;
    emit({ ev: 'fetched', role, id: job.id, attempt });
    if (mode === 'complete-attempt' || mode === 'complete-id') {
      await pause('after-fetch');
      const res = mode === 'complete-attempt'
        ? await boss.complete(queue, { id: job.id, retryCount: job.retryCount })
        : await boss.complete(queue, job.id);
      emit({
        ev: 'result',
        role,
        ok: true,
        affected: res.affected,
      });
      return;
    }
    if (mode !== 'handler') throw new Error(`unknown mode: ${mode}`);
    const fetchedJob = { id: job.id, retryCount: job.retryCount };
    const runStep = async (step, action) => {
      try {
        await action();
        return true;
      } catch (error) {
        emit({ ev: 'refused', role, step, code: error.code ?? null, message: error.message });
        emit({ ev: 'result', role, ok: false });
        return false;
      }
    };
    const reserved = await runStep('reserved', () =>
      fencedTx({ prisma, queue, job: fetchedJob, parts }, (tx) =>
        tx.ledger.create({
          data: { jobId: job.id, subject, stage: 'translate', attempt, event: 'reserved' },
        }),
      ),
    );
    if (!reserved) return;
    emit({ ev: 'external_call', role, attempt });
    await pause('after-external');
    const settled = await runStep('settled', () =>
      fencedTx(
        { prisma, queue, job: fetchedJob, parts, afterCheck: () => pause('in-settled-tx') },
        (tx) => tx.ledger.create({
          data: {
            jobId: job.id,
            subject,
            stage: 'translate',
            attempt,
            event: 'settled',
            detail: { by: role },
          },
        }),
      ),
    );
    if (!settled) return;
    await pause('before-complete');
    const completed = await runStep('complete', () =>
      fencedComplete(
        { prisma, boss, queue, job: fetchedJob, parts },
        null,
        { by: role },
      ),
    );
    if (!completed) return;
    emit({ ev: 'result', role, ok: true });
  } finally {
    try {
      if (boss) await boss.stop({ graceful: false, wait: true });
    } finally {
      try {
        if (prisma) await prisma.$disconnect();
      } finally {
        process.exit(0);
      }
    }
  }
}

await run();
