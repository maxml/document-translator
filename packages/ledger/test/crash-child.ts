const { defineStage, reserve } = require('../src') as any;
const { makeFencedTx } = require('../src/testing') as any;
const { createDbClient } = require('../../db/src') as any;

const jobId = process.env.JOB_ID!;
const subjectId = process.env.SUBJECT!;
const mode = process.env.MODE!;

defineStage({ name: 'improve', onUnknownOutcome: 'outcome-unknown' });

async function main(): Promise<void> {
  const client = createDbClient({ url: process.env.DATABASE_URL!, poolSize: 2 });

  const input = {
    jobId,
    subjectId,
    stage: 'improve',
    estimatedCostMicros: 10,
    capMicros: 1000000,
  };

  if (mode === 'after-commit') {
    await client.$transaction((tx: any) =>
      reserve(makeFencedTx(tx), input),
    );
    process.stdout.write('RESERVED\n');
    await new Promise<void>(() => {
      setInterval(() => undefined, 1000);
    });
  } else if (mode === 'in-transaction') {
    await client.$transaction(
      async (tx: any) => {
        await reserve(
          makeFencedTx(tx),
          input,
        );
        process.stdout.write('HOLDING\n');
        await new Promise<void>(() => undefined);
      },
      { timeout: 120000 },
    );
  } else {
    throw new Error(`Unknown mode: ${mode}`);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
