import { splitDocument, UnitsError } from '@document-translator/units';
import type { Unit } from '@document-translator/units';
import { reserve, settle } from '@document-translator/ledger';
import type { HeldAttempt } from '@document-translator/queue';
import type { QueueFencedTx } from './types';
import type { Claim } from '@document-translator/memo';
import { acceptUnit } from './accept';
import { loadDocument, loadJob, loadUnits } from './data';
import { memoRequestOf } from './request';
import { UNIT_STAGE } from './stages';
import type { PostEngineResult, TextSource, TranslateDeps } from './types';

interface UnitCtx {
  jobId: string;
  unitId: string;
  documentId: string;
  position: number;
  unit: Unit;
  /** Every unit of the document, in order. */
  all: Unit[];
  source: string;
  target: string;
}

interface Outcome {
  text: string;
  textSource: TextSource | null;
  flag: 'kept_source' | null;
  /** Runs inside the same fenced write, before the unit row is written: the ledger settlement and the memo entry. */
  inTx?: (tx: QueueFencedTx) => Promise<void>;
}

/** The text of the unit when its answer is not accepted: the source text, flagged. */
function keptSource(unit: Unit, inTx?: Outcome['inTx']): Outcome {
  return { text: unit.text, textSource: null, flag: 'kept_source', ...(inTx ? { inTx } : {}) };
}

/** Assembles an answer, or returns null when it lost, repeated or invented a placeholder. */
function assembleOrNull(unit: Unit, answer: string): string | null {
  try {
    return unit.assemble(answer);
  } catch (error) {
    if (error instanceof UnitsError && error.code === 'placeholder_mismatch') return null;
    throw error;
  }
}

/** Runs both fenced-write hooks in order; either may be absent. */
function chain(...hooks: Array<Outcome['inTx'] | undefined>): Outcome['inTx'] | undefined {
  const present = hooks.filter((hook): hook is NonNullable<Outcome['inTx']> => hook !== undefined);
  if (present.length === 0) return undefined;
  return async (tx) => {
    for (const hook of present) await hook(tx);
  };
}

/**
 * The step after the engine, when one is registered. A step that cannot do its work keeps the candidate and says so
 * through its own record; a step that throws anyway never fails the unit, unless the item itself was stopped.
 */
async function runPostEngine(
  deps: TranslateDeps, held: HeldAttempt, signal: AbortSignal, ctx: UnitCtx, candidate: string, failure: string | null,
): Promise<PostEngineResult | null> {
  if (deps.postEngine === undefined) return null;
  const languages = { source: ctx.source, target: ctx.target };
  try {
    return await deps.postEngine({
      held, signal, jobId: ctx.jobId, unitId: ctx.unitId, position: ctx.position,
      sourceLanguage: ctx.source, targetLanguage: ctx.target, sourceText: ctx.unit.text, candidate, failure,
      check: (text) => (deps.check ?? acceptUnit)(ctx.unit, text, languages),
      units: async () => {
        const rows = await loadUnits(deps.db, ctx.documentId);
        return ctx.all.map((u, position) => ({ position, sourceText: u.text, resultText: rows[position]?.resultText ?? null }));
      },
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
}

async function writeOutcome(deps: TranslateDeps, held: HeldAttempt, ctx: UnitCtx, outcome: Outcome): Promise<void> {
  await deps.queue.fencedWrite(held, async (tx) => {
    // The job row is locked first and held to the end of the transaction, the way append_job_event orders its writers.
    // Everything after this line, the result write and the count, then sees every completion that committed before it,
    // so the last event of the job always reports done equal to total.
    await tx.$queryRaw`SELECT id FROM jobs WHERE id = ${ctx.jobId}::uuid FOR UPDATE`;
    if (outcome.inTx) await outcome.inTx(tx);
    await tx.$executeRaw`
      UPDATE units SET result_text = ${outcome.text}, text_source = ${outcome.textSource}::text, flag = ${outcome.flag}::text
      WHERE id = ${ctx.unitId}::uuid`;
    const counts = (await tx.$queryRaw`
      SELECT count(*) FILTER (WHERE result_text IS NOT NULL)::int AS done, count(*)::int AS total
      FROM units WHERE document_id = ${ctx.documentId}::uuid`) as Array<{ done: number; total: number }>;
    const payload = { position: ctx.position, stage: UNIT_STAGE, done: counts[0]?.done ?? 0, total: counts[0]?.total ?? 0 };
    await tx.$executeRaw`SELECT public.append_job_event(${ctx.jobId}::uuid, 'unit_done', ${JSON.stringify(payload)}::jsonb)`;
    await deps.queue.complete(tx, held);
  }, { rows: 8 });
}

/** A unit item: one unit of one job. Every write goes through the item's fenced write. */
export async function handleUnit(deps: TranslateDeps, held: HeldAttempt, signal: AbortSignal): Promise<void> {
  const jobId = String(held.data.jobId);
  const unitId = String(held.data.unitId);
  const job = await loadJob(deps.db, jobId);
  const stored = await loadDocument(deps.db, jobId);
  if (job === null || stored === null) throw new Error(`job ${jobId} has no document`);
  const rows = (await deps.db.$queryRaw`
    SELECT position, result_text AS "resultText" FROM units WHERE id = ${unitId}::uuid`) as Array<{ position: number; resultText: string | null }>;
  const row = rows[0];
  if (row === undefined) throw new Error(`unit ${unitId} does not exist`);
  if (job.sourceLanguage === null) throw new Error(`job ${jobId} has no source language`);

  // Delivered again after its result was written: nothing to do but finish the item.
  if (row.resultText !== null) {
    await deps.queue.fencedWrite(held, (tx) => deps.queue.complete(tx, held), { rows: 4 });
    return;
  }

  const all = splitDocument(stored.document);
  const unit = all[row.position];
  if (unit === undefined) throw new Error(`unit ${unitId} has no place in the document`);
  const ctx: UnitCtx = {
    jobId, unitId, documentId: stored.documentId, position: row.position, unit, all,
    source: job.sourceLanguage, target: job.targetLanguage,
  };

  // Nothing but protected spans: no engine, no memo, no ledger row.
  if (!unit.needsEngine) {
    await writeOutcome(deps, held, ctx, { text: unit.assemble(unit.engineText), textSource: null, flag: null });
    return;
  }

  const request = memoRequestOf(deps, unit, { source: ctx.source, target: ctx.target });
  const found = await deps.memo.lookupOrClaim(request, { itemId: held.itemId, retryCount: held.retryCount }, { signal });

  if (found.status === 'hit') {
    const text = assembleOrNull(unit, found.text);
    if (text === null) {
      await writeOutcome(deps, held, ctx, keptSource(unit));
      return;
    }
    const step = await runPostEngine(deps, held, signal, ctx, text, null);
    const inTx = chain(step?.inTx);
    await writeOutcome(deps, held, ctx, {
      text: step?.text ?? text,
      textSource: step?.text != null ? 'improved' : found.waited === true ? 'shared_call' : 'memo',
      flag: null,
      ...(inTx ? { inTx } : {}),
    });
    return;
  }

  // The caller of the engine: reserve, call, then settle, store and write the result in one fenced write.
  const claim: Claim = found.claim;
  let memoStored = false;
  try {
    const { attempt } = await deps.queue.fencedWrite(held, (tx) => reserve(tx, {
      jobId, subjectId: unitId, stage: 'engine', estimatedCostMicros: 0, capMicros: deps.capMicros,
    }), { rows: 2 });
    const settleInput = { jobId, subjectId: unitId, stage: 'engine', attempt } as const;
    const prices = { [deps.identity.modelVersion]: { inputMicrosPerMillion: 0, outputMicrosPerMillion: 0 } };

    let answer;
    try {
      if (deps.beforeEngineCall) await deps.beforeEngineCall(unitId);
      answer = await deps.engine.translate(
        { text: found.text, format: 'text', source: ctx.source, target: ctx.target, requestId: held.itemId }, signal);
      if (deps.afterEngineCall) await deps.afterEngineCall(unitId);
    } catch (error) {
      const errorCode = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'engine_call_failed';
      await deps.queue.fencedWrite(held, (tx) => settle(tx, { ...settleInput, status: 'error', errorCode }, { prices }), { rows: 2 });
      throw error;
    }

    if ('status' in answer) {
      await writeOutcome(deps, held, ctx, keptSource(unit, (tx) =>
        settle(tx, { ...settleInput, status: 'error', errorCode: answer.reason }, { prices })));
      return;
    }

    const assembled = assembleOrNull(unit, answer.text);
    const verdict = assembled === null ? { ok: false as const, reason: 'placeholder_mismatch' } : (deps.check ?? acceptUnit)(unit, assembled, { source: ctx.source, target: ctx.target });
    const settled = (tx: QueueFencedTx) =>
      settle(tx, { ...settleInput, status: 'success', model: deps.identity.modelVersion }, { prices });
    if (assembled === null || !verdict.ok) {
      // The call was made and paid for, but the answer is never stored in the memo. A step may still repair the unit.
      const step = await runPostEngine(deps, held, signal, ctx, assembled ?? answer.text, verdict.ok ? 'rejected' : verdict.reason);
      if (step?.text != null) {
        await writeOutcome(deps, held, ctx, { text: step.text, textSource: 'improved', flag: null, inTx: chain(settled, step.inTx) });
        return;
      }
      await writeOutcome(deps, held, ctx, keptSource(unit, chain(settled, step?.inTx)));
      return;
    }
    const step = await runPostEngine(deps, held, signal, ctx, assembled, null);
    await writeOutcome(deps, held, ctx, {
      text: step?.text ?? assembled, textSource: step?.text != null ? 'improved' : 'engine', flag: null,
      inTx: chain(settled, async (tx) => { await deps.memo.store(tx, claim, answer.text); }, step?.inTx),
    });
    memoStored = true;
  } finally {
    // An accepted answer's claim is removed by the store; every other way out gives the claim back.
    if (!memoStored) await deps.memo.release(claim).catch(() => undefined);
  }
}
