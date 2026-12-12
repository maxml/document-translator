import { createHash } from 'node:crypto';
import { acceptTranslation } from '@document-translator/accepted-translation';
import { reserve, settle } from '@document-translator/ledger';
import { readRecord } from '@document-translator/improve';
import type { Claim, MemoRequest } from '@document-translator/memo';
import type { AcceptResult, TranslateDeps } from '@document-translator/translate';
import { runRegistry } from '../pdf/registry';
import type { RegisteredRun } from '../pdf/registry';
import { Budget, engineLimits, isStale, repairString, withSlot } from './repair';
import { respace } from './spacing';
import type { RepairOutcome } from './repair';
import { translateBySentence } from './sentences';

export type BridgeAnswer =
  | { status: 200; text: string }
  | { status: 401 | 409 | 502; reason: string };

const budget = new Budget();
const engineSlots = new Budget(engineLimits);

/** The error code a settled engine call carries when its answer was refused and the string kept its source text. */
export const KEPT_SOURCE = 'kept_source';

const PLACEHOLDER =/\{v\d+\}/g;

/** Placeholders in equal placeholders out: the same `{vN}` tokens with the same counts. */
export function placeholdersMatch(source: string, answer: string): boolean {
  const count = (text: string): string => [...(text.match(PLACEHOLDER) ?? [])].sort().join(',');
  return count(source) === count(answer);
}

/** The string is identified by its text within its job: the ledger subject is derived from the text. */
export function subjectOf(text: string): string {
  return `pdf-${createHash('sha256').update(text).digest('hex').slice(0, 32)}`;
}

async function isActiveAttempt(deps: TranslateDeps, run: RegisteredRun): Promise<boolean> {
  const rows = (await deps.db.$queryRaw`
    SELECT state, retry_count AS "retryCount" FROM pgboss.job WHERE name = ${run.held.kind} AND id = ${run.held.itemId}::uuid`) as Array<{
    state: string;
    retryCount: number;
  }>;
  return rows[0]?.state === 'active' && rows[0].retryCount === run.held.retryCount;
}

/** Records the final answer of a string in the run: the neighbours the agent reads, and a repeat's answer. */
function finish(run: RegisteredRun, text: string, answer: string, notFull: boolean): void {
  run.results.set(text, answer);
  if (answer !== text || notFull) run.answers.set(text, answer);
  if (notFull) run.retained.add(text);
}

/** The answer check of the Markdown path, and the placeholders of the whole string. */
function checkOf(run: RegisteredRun, text: string): (candidate: string) => AcceptResult {
  return (candidate) => {
    const verdict = acceptTranslation({
      block: { id: subjectOf(text), text, protectedSpans: [], translatable: true },
      language: run.target, sourceLanguage: run.source, text: candidate,
    });
    if (!verdict.ok) return { ok: false, reason: verdict.reason };
    return placeholdersMatch(text, candidate) ? { ok: true } : { ok: false, reason: 'placeholders_changed' };
  };
}

/**
 * What a refused string, or an accepted one that looks untranslated, gets: a model repair of the whole string, then the
 * string sentence by sentence (a refused string only), then the source text. Never fails for a model failure.
 */
async function repair(
  deps: TranslateDeps, run: RegisteredRun, text: string, candidate: string, failure: string | null, signal: AbortSignal, useModel: boolean,
): Promise<RepairOutcome> {
  const startedAt = { get value() { return run.repairStartedAt; }, set value(v: number | null) { run.repairStartedAt = v; } };
  return repairString({
    step: useModel ? deps.postEngine : undefined, held: run.held, jobId: run.jobId, subjectId: subjectOf(text), position: Math.max(0, run.order.indexOf(text)),
    source: run.source, target: run.target, text, candidate, failure, signal, budget,
    check: checkOf(run, text),
    placeholders: (answer) => placeholdersMatch(text, answer),
    units: async () => run.order.map((sourceText, position) => ({ position, sourceText, resultText: run.results.get(sourceText) ?? null })),
    fallback: failure === null ? null : {
      // A refusal of one sentence is null (the sentence keeps its source); anything the engine throws is a failure of the
      // engine and goes up to the caller, as for the first call of the string.
      translateOne: async (sentence, sentenceSignal) => {
        const answer = await withSlot(engineSlots, sentenceSignal, () =>
          deps.engine.translate({ text: sentence, format: 'text', source: run.source, target: run.target, requestId: run.held.itemId }, sentenceSignal));
        return 'status' in answer ? null : respace(sentence, answer.text);
      },
      // Per sentence, and for the joined text against the whole string: the check of the Markdown path on the source it is given.
      accept: (source, answer) =>
        placeholdersMatch(source, answer) && acceptTranslation({
          block: { id: subjectOf(source), text: source, protectedSpans: [], translatable: true },
          language: run.target, sourceLanguage: run.source, text: answer,
        }).ok,
      bySentence: translateBySentence,
    },
  }, startedAt);
}

/** An accepted answer: the model may still repair it when the improvement rule flags it; the engine answer is the floor. */
async function afterEngine(deps: TranslateDeps, run: RegisteredRun, text: string, accepted: string, recorded: boolean, signal: AbortSignal): Promise<string> {
  if (deps.postEngine === undefined || recorded) return accepted;
  const outcome = await repair(deps, run, text, accepted, null, signal, true);
  const write = outcome.inTx;
  if (write !== undefined) await deps.queue.fencedWrite(run.held, (tx) => write(tx), { rows: 8 });
  if (outcome.improved) { finish(run, text, outcome.text, false); return outcome.text; }
  return accepted;
}

/**
 * One string the engine asks to have translated, for the run with this token. A call without a registered token, or of
 * a run whose item is no longer the active attempt, is refused and writes nothing. The string goes through the memo
 * (a stored answer is returned with no engine call, and one string asked for at once is one call), the engine adapter
 * and the acceptance check of the Markdown path. An answer that is not accepted, or that lost a placeholder, is
 * replaced by the source text and stored nowhere. Every write goes through the fenced write of the registered item.
 */
export async function bridgeTranslate(deps: TranslateDeps, token: string | undefined, text: string, signal: AbortSignal): Promise<BridgeAnswer> {
  const run = token === undefined || token === '' ? undefined : runRegistry.get(token);
  if (run === undefined) return { status: 401, reason: 'unknown run token' };
  // The one place a string can go unanswered: whatever is not a 200 (or throws) is counted on the run, so the handler
  // cannot take the engine's source-text fallback for a result.
  try {
    const answer = await answerString(deps, run, text, signal);
    // Never cleared by a later success: the engine keeps the source text of the occurrence that failed, and another
    // occurrence of the same text cannot repair it.
    if (answer.status !== 200) run.unresolved.add(text);
    return answer;
  } catch (error) {
    run.unresolved.add(text);
    // A write the queue refused because the item is no longer the active attempt: answered as a stale attempt.
    if (isStale(error)) return { status: 409, reason: 'stale_attempt' };
    throw error;
  }
}

async function answerString(deps: TranslateDeps, run: RegisteredRun, text: string, signal: AbortSignal): Promise<BridgeAnswer> {
  if (!(await isActiveAttempt(deps, run))) return { status: 409, reason: 'the run is not the active attempt of its item' };
  if (text.trim() === '') return { status: 200, text };
  run.asked.add(text);
  if (!run.order.includes(text)) run.order.push(text);
  // A string already answered with something other than the engine's accepted text (its source text, a sentence-by-
  // sentence translation, a model repair) in this run is not asked of the engine again, and gets the same answer.
  const prior = run.answers.get(text) ?? (run.retained.has(text) ? text : undefined);
  if (prior !== undefined) return { status: 200, text: prior };
  const subjectId = subjectOf(text);
  // A string an earlier delivery of this job already repaired is answered with the repair, with no call of any kind;
  // one whose record says the model was tried is not given to the model again.
  const record = await readRecord(deps.db, run.jobId, subjectId).catch(() => null);
  const recorded = record !== null;
  if (record?.outcome === 'improved' && record.improvedText !== null && checkOf(run, text)(record.improvedText).ok) {
    finish(run, text, record.improvedText, false);
    return { status: 200, text: record.improvedText };
  }

  const request: MemoRequest = {
    engineId: deps.identity.engineId,
    imageDigest: deps.identity.imageDigest,
    modelVersion: deps.identity.modelVersion,
    source: run.source,
    target: run.target,
    format: 'text',
    glossary: 'no-hint',
    text,
  };
  const holder = { itemId: run.held.itemId, retryCount: run.held.retryCount };
  const found = await deps.memo.lookupOrClaim(request, holder, { signal });
  if (found.status === 'hit') {
    const stored = respace(text, found.text);
    if (!placeholdersMatch(text, stored)) {
      finish(run, text, text, true);
      return { status: 200, text };
    }
    return { status: 200, text: await afterEngine(deps, run, text, stored, recorded, signal) };
  }

  const claim: Claim = found.claim;
  let stored = false;
  try {
    // The same string asked at once was answered with something else than the engine's text while this call waited.
    const again = run.answers.get(text);
    if (again !== undefined) return { status: 200, text: again };
    // A string whose engine call was settled with the explicit kept-source marker was answered with its source text (a
    // refused translation) by an earlier attempt of this job: that is not asked again after a redelivery either. An
    // accepted translation settles without the marker, so a lost memo entry never turns one into kept source.
    const settled = (await deps.db.$queryRaw`
      SELECT 1 AS one FROM ledger_events
      WHERE job_id = ${run.jobId}::uuid AND subject_id = ${subjectId}::text AND stage = 'engine'
        AND event = 'settled' AND status = 'success' AND error_code = ${KEPT_SOURCE}::text LIMIT 1`) as unknown[];
    if (settled.length > 0) {
      // The refusal was settled before; the model has had its turn when a record says so (its turns are stored). The
      // sentence path is free and not stored, so it is run again.
      let again: RepairOutcome;
      try {
        again = await repair(deps, run, text, text, 'engine_refused', signal, !recorded);
      } catch (error) {
        if (signal.aborted || isStale(error)) throw error;
        return { status: 502, reason: typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'engine_call_failed' };
      }
      const write = again.inTx;
      if (write !== undefined) await deps.queue.fencedWrite(run.held, (tx) => write(tx), { rows: 8 });
      finish(run, text, again.text, again.notFull);
      return { status: 200, text: again.text };
    }
    const { attempt } = await deps.queue.fencedWrite(run.held, (tx) => reserve(tx, {
      jobId: run.jobId, subjectId, stage: 'engine', estimatedCostMicros: 0, capMicros: deps.capMicros,
    }), { rows: 2 });
    const settleInput = { jobId: run.jobId, subjectId, stage: 'engine', attempt } as const;
    const prices = { [deps.identity.modelVersion]: { inputMicrosPerMillion: 0, outputMicrosPerMillion: 0 } };
    // The call was made and answered, but its answer is not used: settled as made (cost 0) with the explicit marker.
    const settleKept = (tx: Parameters<typeof settle>[0]) =>
      settle(tx, { ...settleInput, status: 'success', errorCode: KEPT_SOURCE, model: deps.identity.modelVersion }, { prices });
    // The call was made but its answer is not used: the string goes to the model, then to the sentences, then keeps its
    // source text. The settlement with the kept-source marker and the model's record are one write, so a delivery that
    // finds the marker also finds the record.
    const refused = async (candidate: string, failure: string): Promise<BridgeAnswer> => {
      let outcome: RepairOutcome;
      try {
        outcome = await repair(deps, run, text, candidate, failure, signal, !recorded);
      } catch (error) {
        if (signal.aborted || isStale(error)) throw error;
        // The engine failed on a sentence: the string is not answered (not a fault of the text), the call is settled as
        // failed, and the item is delivered again.
        const errorCode = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'engine_call_failed';
        await deps.queue.fencedWrite(run.held, (tx) => settle(tx, { ...settleInput, status: 'error', errorCode }, { prices }), { rows: 2 });
        return { status: 502, reason: errorCode };
      }
      const write = outcome.inTx;
      await deps.queue.fencedWrite(run.held, async (tx) => {
        await settleKept(tx);
        if (write !== undefined) await write(tx);
      }, { rows: 10 });
      finish(run, text, outcome.text, outcome.notFull);
      return { status: 200, text: outcome.text };
    };
    let answer;
    try {
      answer = await deps.engine.translate({ text: found.text, format: 'text', source: run.source, target: run.target, requestId: run.held.itemId }, signal);
    } catch (error) {
      const errorCode = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'engine_call_failed';
      await deps.queue.fencedWrite(run.held, (tx) => settle(tx, { ...settleInput, status: 'error', errorCode }, { prices }), { rows: 2 });
      return { status: 502, reason: errorCode };
    }
    if ('status' in answer) {
      // The engine answered, and its answer is a refusal of this string: the call is settled as made (cost 0), so the
      // string is known as kept in the source language and is not asked again, also after a redelivery.
      return await refused(text, 'engine_refused');
    }
    // The engine drops the space beside a placeholder; the source says where it was.
    const engineText = respace(text, answer.text);
    const verdict = acceptTranslation({
      block: { id: subjectId, text, protectedSpans: [], translatable: true },
      language: run.target,
      sourceLanguage: run.source,
      text: engineText,
    });
    const settleSuccess = (tx: Parameters<typeof settle>[0]) => settle(tx, { ...settleInput, status: 'success', model: deps.identity.modelVersion }, { prices });
    if (!verdict.ok || !placeholdersMatch(text, engineText)) {
      // The call was made and paid for, but a refused answer is never stored in the memo: the engine keeps the source.
      return await refused(engineText, verdict.ok ? 'placeholders_changed' : verdict.reason);
    }
    await deps.queue.fencedWrite(run.held, async (tx) => {
      await settleSuccess(tx);
      await deps.memo.store(tx, claim, engineText);
    }, { rows: 4 });
    stored = true;
    return { status: 200, text: await afterEngine(deps, run, text, engineText, recorded, signal) };
  } catch (error) {
    if (isStale(error)) return { status: 409, reason: 'stale_attempt' };
    throw error;
  } finally {
    if (!stored) await deps.memo.release(claim).catch(() => undefined);
  }
}
