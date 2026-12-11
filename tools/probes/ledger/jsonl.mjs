import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { urls, line, newPrisma } from './db.mjs';

if (!isMainThread) {
  const { file } = workerData;
  for (let i = 0; i < workerData.count; i += 1) {
    fs.appendFileSync(file, JSON.stringify({ writer: workerData.id, n: i, event: 'reserved', pad: 'x'.repeat(200) }) + '\n');
  }
  parentPort.postMessage('done');
} else {
  main().catch((error) => {
    console.error('JSONL probe failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

function readLines(file) {
  const pieces = fs.readFileSync(file, 'utf8').split('\n');
  if (pieces.at(-1) === '') pieces.pop();
  return pieces;
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-jsonl-'));
  let prisma;
  try {
    const file = path.join(dir, 'ledger.jsonl');
    prisma = await newPrisma(urls.app);
    const jobId = randomUUID();
    fs.appendFileSync(file, JSON.stringify({ jobId, subject: 'unit-j1', stage: 'translate', attempt: 0, event: 'reserved' }) + '\n');
    try {
      await prisma.$transaction(async (tx) => {
        await tx.ledger.create({ data: { jobId, subject: 'unit-j1', stage: 'translate', attempt: 0, event: 'reserved' } });
        throw new Error('rollback');
      });
    } catch { /* The rollback is expected. */ }
    const n = readLines(file).length;
    const m = await prisma.ledger.count({ where: { subject: 'unit-j1' } });
    line('J1 after the failed unit of work', {
      'file lines': n, 'database rows': m, diverged: n !== m,
    });
    const writers = path.join(dir, 'writers.jsonl');
    await Promise.all([0, 1].map((id) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { id, count: 2000, file: writers },
      });
      worker.once('message', (message) => {
        if (message === 'done') resolve();
      });
      worker.once('error', reject);
    })));
    const appended = readLines(writers);
    let bad = 0;
    const counts = [0, 0];
    for (const text of appended) {
      try {
        const entry = JSON.parse(text);
        counts[entry.writer] += 1;
      } catch {
        bad += 1;
      }
    }
    line('J2 two writers, 2000 lines each', {
      lines: appended.length, 'parse errors': bad, 'writer 0': counts[0], 'writer 1': counts[1],
    });
    const rewritten = readLines(writers);
    const first = JSON.parse(rewritten[0]);
    first.event = 'settled';
    rewritten[0] = JSON.stringify(first);
    fs.writeFileSync(writers, rewritten.join('\n') + '\n');
    const succeeded = JSON.parse(readLines(writers)[0]).event === 'settled';
    line('J3 an old line rewritten by the account that writes the file', { succeeded });
    line('J3 same attempt on the database ledger', 'refused for the application role, see the roles probe');
    const otherJobId = randomUUID();
    for (const event of ['reserved', 'settled']) {
      fs.appendFileSync(file, JSON.stringify({ jobId: otherJobId, event }) + '\n');
    }
    const scanned = readLines(file);
    const open = new Set();
    for (const text of scanned) {
      const entry = JSON.parse(text);
      if (entry.event === 'reserved') open.add(entry.jobId);
      if (entry.event === 'settled') open.delete(entry.jobId);
    }
    line('J4 open reservations found by a full scan of the file', open.size);
    line('J4 lines scanned', scanned.length);
  } finally {
    if (prisma) await prisma.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
