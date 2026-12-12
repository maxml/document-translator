import { createHash } from 'node:crypto';
import { acceptTranslation } from '@document-translator/accepted-translation';
import { reserve, settle } from '@document-translator/ledger';
import type { Claim, MemoRequest } from '@document-translator/memo';
import type { TranslateDeps } from '@document-translator/translate';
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

const PLACEHOLDER = /\{v\d+\}/g;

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
  if (!(await isActiveAttempt(deps, run))) return { status: 409, reason: 'the run is not the active attempt of its item' };
  if (text.trim() === '') return { status: 200, text };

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
    return { status: 200, text: placeholdersMatch(text, found.text) ? await afterEngine(run, text, found.text) : text };
  }

  const claim: Claim = found.claim;
  let stored = false;
  try {
    const subjectId = subjectOf(text);
    const { attempt } = await deps.queue.fencedWrite(run.held, (tx) => reserve(tx, {
      jobId: run.jobId, subjectId, stage: 'engine', estimatedCostMicros: 0, capMicros: deps.capMicros,
    }), { rows: 2 });
    const settleInput = { jobId: run.jobId, subjectId, stage: 'engine', attempt } as const;
    const prices = { [deps.identity.modelVersion]: { inputMicrosPerMillion: 0, outputMicrosPerMillion: 0 } };
    let answer;
    try {
      answer = await deps.engine.translate({ text: found.text, format: 'text', source: run.source, target: run.target, requestId: run.held.itemId }, signal);
    } catch (error) {
      const errorCode = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'engine_call_failed';
      await deps.queue.fencedWrite(run.held, (tx) => settle(tx, { ...settleInput, status: 'error', errorCode }, { prices }), { rows: 2 });
      return { status: 502, reason: errorCode };
    }
    if ('status' in answer) {
      await deps.queue.fencedWrite(run.held, (tx) => settle(tx, { ...settleInput, status: 'error', errorCode: answer.reason }, { prices }), { rows: 2 });
      return { status: 200, text };
    }
    const verdict = acceptTranslation({
      block: { id: subjectId, text, protectedSpans: [], translatable: true },
      language: run.target,
      sourceLanguage: run.source,
      text: answer.text,
    });
    const settled = (tx: Parameters<typeof settle>[0]) => settle(tx, { ...settleInput, status: 'success', model: deps.identity.modelVersion }, { prices });
    if (!verdict.ok || !placeholdersMatch(text, answer.text)) {
      // The call was made and paid for, but a refused answer is never stored in the memo: the engine keeps the source.
      await deps.queue.fencedWrite(run.held, (tx) => settled(tx), { rows: 2 });
      return { status: 200, text };
    }
    await deps.queue.fencedWrite(run.held, async (tx) => {
      await settled(tx);
      await deps.memo.store(tx, claim, answer.text);
    }, { rows: 4 });
    stored = true;
    return { status: 200, text: await afterEngine(run, text, answer.text) };
  } catch (error) {
    if ((error as { code?: unknown }).code === 'stale_attempt') return { status: 409, reason: 'stale_attempt' };
    throw error;
  } finally {
    if (!stored) await deps.memo.release(claim).catch(() => undefined);
  }
}
