import { createHash } from 'node:crypto';
import { acceptTranslation } from '@document-translator/accepted-translation';
import { reserve, settle } from '@document-translator/ledger';
import type { Claim, MemoRequest } from '@document-translator/memo';
import type { TranslateDeps } from '@document-translator/translate';
import { storableText } from '../pdf/kept';
import { runRegistry } from '../pdf/registry';
import type { RegisteredRun } from '../pdf/registry';

export type BridgeAnswer =
  | { status: 200; text: string }
  | { status: 401 | 409 | 502; reason: string };

/**
 * A step that runs on the accepted machine translation of one string, after the check and before the answer goes to the
 * engine: the place of the glossary and of the improvement stage on the PDF path. It returns the text to answer with
 * (the same text when it changes nothing). None is registered in this version.
 */
export type PostEngineStep = (input: { jobId: string; source: string; target: string; sourceText: string; text: string }) => Promise<string>;
export const postEngineSteps: PostEngineStep[] = [];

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

async function afterEngine(run: RegisteredRun, sourceText: string, accepted: string): Promise<string> {
  let text = accepted;
  for (const step of postEngineSteps) {
    text = await step({ jobId: run.jobId, source: run.source, target: run.target, sourceText, text });
  }
  return text;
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
    throw error;
  }
}

async function answerString(deps: TranslateDeps, run: RegisteredRun, text: string, signal: AbortSignal): Promise<BridgeAnswer> {
  if (!(await isActiveAttempt(deps, run))) return { status: 409, reason: 'the run is not the active attempt of its item' };
  if (text.trim() === '') return { status: 200, text };
  run.asked.add(text);
  // A string already answered with its source text in this run is not asked of the engine again.
  if (run.retained.has(text)) return { status: 200, text };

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
    if (!placeholdersMatch(text, found.text)) {
      run.retained.add(text);
      return { status: 200, text };
    }
    return { status: 200, text: await afterEngine(run, text, found.text) };
  }

  const claim: Claim = found.claim;
  let stored = false;
  try {
    const subjectId = subjectOf(text);
    // The same string asked at once was answered with its source text while this call waited for the claim.
    if (run.retained.has(text)) return { status: 200, text };
    // A string whose engine call was settled with the explicit kept-source marker was answered with its source text (a
    // refused translation) by an earlier attempt of this job: that is not asked again after a redelivery either. An
    // accepted translation settles without the marker, so a lost memo entry never turns one into kept source.
    const settled = (await deps.db.$queryRaw`
      SELECT 1 AS one FROM ledger_events
      WHERE job_id = ${run.jobId}::uuid AND subject_id = ${subjectId}::text AND stage = 'engine'
        AND event = 'settled' AND status = 'success' AND error_code = ${KEPT_SOURCE}::text LIMIT 1`) as unknown[];
    if (settled.length > 0) {
      run.retained.add(text);
      return { status: 200, text };
    }
    const { attempt } = await deps.queue.fencedWrite(run.held, (tx) => reserve(tx, {
      jobId: run.jobId, subjectId, stage: 'engine', estimatedCostMicros: 0, capMicros: deps.capMicros,
    }), { rows: 2 });
    const settleInput = { jobId: run.jobId, subjectId, stage: 'engine', attempt } as const;
    const prices = { [deps.identity.modelVersion]: { inputMicrosPerMillion: 0, outputMicrosPerMillion: 0 } };
    // The call was made and answered, but its answer is not used: settled as made (cost 0) with the explicit marker.
    const settleKept = (tx: Parameters<typeof settle>[0]) =>
      settle(tx, { ...settleInput, status: 'success', errorCode: KEPT_SOURCE, model: deps.identity.modelVersion }, { prices });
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
      await deps.queue.fencedWrite(run.held, (tx) => settleKept(tx), { rows: 2 });
      run.retained.add(text);
      return { status: 200, text };
    }
    const verdict = acceptTranslation({
      block: { id: subjectId, text, protectedSpans: [], translatable: true },
      language: run.target,
      sourceLanguage: run.source,
      text: answer.text,
    });
    const settleSuccess = (tx: Parameters<typeof settle>[0]) => settle(tx, { ...settleInput, status: 'success', model: deps.identity.modelVersion }, { prices });
    if (!verdict.ok || !placeholdersMatch(text, answer.text)) {
      // The call was made and paid for, but a refused answer is never stored in the memo: the engine keeps the source.
      await deps.queue.fencedWrite(run.held, (tx) => settleKept(tx), { rows: 2 });
      run.retained.add(text);
      return { status: 200, text };
    }
    // The memo entry is a text column: a NUL character (or a lone surrogate) of the answer, which a string of a broken
    // font map carries through the engine, becomes U+FFFD, so the store cannot refuse it; the engine gets the same text.
    const accepted = storableText(answer.text);
    await deps.queue.fencedWrite(run.held, async (tx) => {
      await settleSuccess(tx);
      await deps.memo.store(tx, claim, accepted);
    }, { rows: 4 });
    stored = true;
    return { status: 200, text: await afterEngine(run, text, accepted) };
  } catch (error) {
    if ((error as { code?: unknown }).code === 'stale_attempt') return { status: 409, reason: 'stale_attempt' };
    throw error;
  } finally {
    if (!stored) await deps.memo.release(claim).catch(() => undefined);
  }
}
