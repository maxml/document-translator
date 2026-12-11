import * as fs from 'node:fs';
import * as path from 'node:path';
import type { HeldAttempt } from '../../../../../packages/queue/src';
import { defineStage, reserve, settle } from '../../../../../packages/ledger/src';
import type { HandlerContext } from './handlers';
import { waitGate } from './handlers';

export async function runStaged(ctx: HandlerContext, held: HeldAttempt, signal: AbortSignal): Promise<void> {
  const retry = held.retryCount;
  const stale = retry === 0;
  ctx.emit('HANDLE', { itemId: held.itemId, retry, mode: 'staged', unitId: held.data.unitId });
  defineStage({ name: 'improve', onUnknownOutcome: 'outcome-unknown' });
  const queue = ctx.getQueue();
  const data = held.data;
  const jobId = data.jobId as string;
  const unitId = data.unitId as string;
  const documentId = data.documentId as string;
  const pausePoint = data.pausePoint as 'settled' | 'turns' | 'blocks' | 'completion' | 'in-fence' | undefined;
  const holdSecond = data.holdSecond as boolean | undefined;
  const write = async <T>(fn: (f: any) => Promise<T> | T, rows: number): Promise<T> => {
    try {
      return await queue.fencedWrite(held, fn, { rows });
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null) {
        const details = error as { code?: unknown; heldRetryCount?: unknown; currentRetryCount?: unknown };
        if (details.code === 'stale_attempt') {
          ctx.emit('STALE', { itemId: held.itemId, retry, code: 'stale_attempt', heldRetryCount: details.heldRetryCount, currentRetryCount: details.currentRetryCount });
        }
      }
      throw error;
    }
  };

  const pause = async (name: string, file: string): Promise<boolean> => {
    if (signal.aborted) return false;
    await waitGate(ctx, held, name, file);
    return !signal.aborted;
  };

  const pollFile = async (file: string): Promise<boolean> => {
    while (true) {
      if (signal.aborted) return false;
      if (fs.existsSync(path.join(ctx.gateDir, file))) return true;
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  };

  for (let t = 0; t < 3; t++) {
    if (signal.aborted) return;
    const existingTurn = await ctx.db.$queryRaw`SELECT 1 AS one FROM test_turns WHERE job_id = ${jobId}::uuid AND unit_id = ${unitId}::uuid AND turn_index = ${t}::int`;
    if (existingTurn.length > 0) continue;
    const { attempt } = await write((f: any) => reserve(f, { jobId, subjectId: unitId, turnIndex: t, stage: 'improve', estimatedCostMicros: 10, capMicros: 1000000 }), 2);
    const text = 'p' + retry + '-t' + t;
    ctx.emit('CALL', { itemId: held.itemId, retry, turn: t, text });
    if (stale && pausePoint === 'settled' && t === 1) {
      if (!(await pause('settled', 'stale.go'))) return;
    }
    const settlement = { jobId, subjectId: unitId, turnIndex: t, stage: 'improve', attempt, status: 'success' as const, model: 'm-a', tokensIn: 1, tokensOut: 1, text };
    if (stale && pausePoint === 'in-fence' && t === 1) {
      await write(async (f: any) => {
        ctx.emit('POINT', { itemId: held.itemId, retry, name: 'in-fence' });
        if (!(await pollFile('stale.go'))) return;
        await settle(f, settlement, { prices: { 'm-a': { inputMicrosPerMillion: 1, outputMicrosPerMillion: 1 } } });
      }, 2);
      if (signal.aborted) return;
    } else {
      await write((f: any) => settle(f, settlement, { prices: { 'm-a': { inputMicrosPerMillion: 1, outputMicrosPerMillion: 1 } } }), 2);
    }
    if (signal.aborted) return;
    await write(async (f: any) => {
      await f.$executeRaw`INSERT INTO test_turns (job_id, unit_id, turn_index, attempt, text) VALUES (${jobId}::uuid, ${unitId}::uuid, ${t}::int, ${retry}::int, ${text}) ON CONFLICT (job_id, unit_id, turn_index) DO UPDATE SET attempt = EXCLUDED.attempt, text = EXCLUDED.text`;
    }, 1);
    if (stale && pausePoint === 'turns' && t === 0) {
      if (!(await pause('turns', 'stale.go'))) return;
    }
  }

  for (let b = 0; b < 2; b++) {
    if (signal.aborted) return;
    const existingBlock = await ctx.db.$queryRaw`SELECT 1 AS one FROM blocks WHERE document_id = ${documentId}::uuid AND position = ${b}::int`;
    if (existingBlock.length > 0) continue;
    await write(async (f: any) => {
      await f.$executeRaw`INSERT INTO blocks (document_id, position, kind, source_text) VALUES (${documentId}::uuid, ${b}::int, 'paragraph', ${'b' + retry + '-' + b}) ON CONFLICT (document_id, position) DO UPDATE SET source_text = EXCLUDED.source_text`;
    }, 1);
    if (stale && pausePoint === 'blocks' && b === 0) {
      if (!(await pause('blocks', 'stale.go'))) return;
    }
  }

  if (stale && pausePoint === 'completion') {
    if (!(await pause('completion', 'stale.go'))) return;
  }
  if (!stale && holdSecond === true) {
    if (!(await pause('second', 'second.go'))) return;
  }
  if (signal.aborted) return;
  await write((f: any) => queue.complete(f, held), 1);
  ctx.emit('DONE', { itemId: held.itemId, retry });
}
