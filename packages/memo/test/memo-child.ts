const { createMemo } = require('../src') as any;
const { createDbClient } = require('../../db/src') as any;
const { createEngineAdapter } = require('../../engine/src/adapter') as any;
const { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM } = require('../../engine/src/testing/stub-engine') as any;
const { defineStage } = require('../../ledger/src') as any;
const { makeFencedTx } = require('../../queue/testing') as any;
const { runCaller, callEngine, recordCall } = require('./caller-flow') as any;

const readline = require('readline') as any;

const input = readline.createInterface({ input: process.stdin });
const queued: string[] = [];
const waiting: Array<(line: string) => void> = [];

input.on('line', (line: string) => {
  const resolve = waiting.shift();
  if (resolve) resolve(line);
  else queued.push(line);
});

function nextLine(): Promise<string> {
  if (queued.length > 0) return Promise.resolve(queued.shift() as string);
  return new Promise((resolve) => waiting.push(resolve));
}

function emit(value: unknown): void {
  process.stdout.write(JSON.stringify(value) + '\n');
}

async function closeClient(app: any): Promise<void> {
  await app.$disconnect();
}

async function main(): Promise<void> {
  const params = JSON.parse(process.env.PARAMS || '{}');
  const request = params.request;
  const who = params.who;
  const mode = process.env.MODE || '';
  const leaseMs = Number(process.env.LEASE_MS);
  const pollIntervalMs = Number(process.env.POLL_MS);
  const timeoutMs = Number(process.env.TIMEOUT_MS);
  const retries = Number(process.env.RETRIES);
  defineStage({ name: 'engine', onUnknownOutcome: 'resend' });
  const app = createDbClient({ url: process.env.DATABASE_URL, poolSize: 25 });
  const memo = createMemo({ db: app, leaseMs, pollIntervalMs });
  const engine = createEngineAdapter({
    baseUrl: process.env.STUB_URL,
    imageDigest: DEFAULT_DIGEST,
    modelsChecksum: DEFAULT_MODELS_CHECKSUM,
    timeoutMs,
    retries,
  });
  const deps = { memo, app, engine, jobId: process.env.JOB_ID, callLog: process.env.CALL_LOG };

  emit({ ev: 'ready' });

  if (mode === 'burst') {
    while ((await nextLine()) !== 'go') {}
    const count = Number(params.count || 0);
    const results = await Promise.all(Array.from({ length: count }, (_, i) =>
      runCaller(deps, request, {
        itemId: who.itemId + '-' + i,
        retryCount: 0,
        tag: 'child-' + i,
      }, { delayMs: params.delayMs }),
    ));
    emit({ ev: 'burst-done', results: results.map((result: any) => ({ kind: result.kind, text: result.text })) });
    await closeClient(app);
    process.exit(0);
  }

  if (mode === 'write') {
    const result = await runCaller(deps, request, who, { delayMs: params.delayMs });
    emit({ ev: 'done', kind: result.kind, text: result.text });
    await closeClient(app);
    process.exit(0);
  }

  if (mode === 'hold') {
    const result = await memo.lookupOrClaim(request, {
      itemId: who.itemId,
      retryCount: who.retryCount,
    });
    if (result.status === 'hit') {
      emit({ ev: 'hit', text: result.text });
      await closeClient(app);
      process.exit(0);
    }
    if (result.status !== 'claimed') throw new Error('Unexpected memo status');
    const claim = result.claim;
    recordCall(process.env.CALL_LOG, { tag: who.tag ?? who.itemId, text: result.text });
    emit({ ev: 'claimed', claim, text: result.text });
    while (true) {
      const line = await nextLine();
      if (line === 'exit') {
        await closeClient(app);
        process.exit(0);
      }
      if (line === 'release') {
        await memo.release(claim);
        emit({ ev: 'released' });
        continue;
      }
      if (line.startsWith('store ')) {
        const text = line.slice(6);
        try {
          const stored = await app.$transaction((tx: any) => memo.store(makeFencedTx(tx), claim, text), { timeout: 30000, maxWait: 30000 });
          emit({ ev: 'stored', text: stored });
        } catch (error: any) {
          emit({ ev: 'store-refused', code: error.code, message: error.message });
        }
      }
    }
  }

  throw new Error('Unknown mode: ' + mode);
}

main().catch((error: any) => {
  console.error(error);
  process.exit(1);
});
