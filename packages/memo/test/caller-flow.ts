import * as fs from 'fs';

export interface FlowDeps {
  memo: any;
  app: any;
  engine: any;
  jobId: string;
  callLog: string;
}

export interface Who {
  itemId: string;
  retryCount: number;
  tag?: string;
}

export interface FlowOptions {
  delayMs?: number;
  gate?: Promise<void>;
}

export interface FlowResult {
  kind: 'hit' | 'claimed';
  text: string;
  claim?: { id: string; key: string };
}

export function recordCall(callLog: string, entry: { tag: string; text: string }): void {
  const line = JSON.stringify({ tag: entry.tag, text: entry.text, at: Date.now() });
  fs.appendFileSync(callLog, line + '\n');
}

export function readCalls(callLog: string): Array<{ tag: string; text: string; at: number }> {
  if (!fs.existsSync(callLog)) return [];
  return fs
    .readFileSync(callLog, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callEngine(
  deps: FlowDeps,
  coreText: string,
  request: any,
  who: Who,
  opts?: FlowOptions,
): Promise<string> {
  recordCall(deps.callLog, { tag: who.tag ?? who.itemId, text: coreText });
  if (opts?.gate) await opts.gate;
  if (opts?.delayMs) await sleep(opts.delayMs);
  const answer = await deps.engine.translate(
    { text: coreText, format: request.format, source: request.source, target: request.target, requestId: who.itemId },
    AbortSignal.timeout(20000),
  );
  if (answer && answer.status === 'answer_refused') {
    throw new Error('answer refused');
  }
  return answer.text;
}

export async function runCaller(
  deps: FlowDeps,
  request: any,
  who: Who,
  opts?: FlowOptions,
): Promise<FlowResult> {
  const found = await deps.memo.lookupOrClaim(request, {
    itemId: who.itemId,
    retryCount: who.retryCount,
  });
  if (found.status === 'hit') return { kind: 'hit', text: found.text };
  const claim = found.claim;
  const { reserve, settle } = require('../../ledger/src');
  const { makeFencedTx } = require('../../queue/testing');
  const txOpts = { timeout: 30000, maxWait: 30000 };
  const subjectId = claim.key;

  const reserved = await deps.app.$transaction(async (tx: any) => {
    return reserve(makeFencedTx(tx), {
      jobId: deps.jobId,
      subjectId,
      stage: 'engine',
      estimatedCostMicros: 0,
      capMicros: 1000000,
    });
  }, txOpts);
  const attempt = reserved.attempt;

  let engineText: string;
  try {
    engineText = await callEngine(deps, found.text, request, who, opts);
  } catch (err) {
    await deps.memo.release(claim);
    throw err;
  }

  try {
    const stored = await deps.app.$transaction(async (tx: any) => {
      const f = makeFencedTx(tx);
      await settle(f, { jobId: deps.jobId, subjectId, stage: 'engine', attempt, status: 'success' }, { prices: {} });
      return deps.memo.store(f, claim, engineText);
    }, txOpts);
    return { kind: 'claimed', text: stored.text, claim };
  } catch (err) {
    try {
      await deps.memo.release(claim);
    } catch {
      // the original error is the one that matters
    }
    throw err;
  }
}
