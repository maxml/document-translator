import { defineStage, priceCost, reserve, settle } from '@document-translator/ledger';
import { classifyFailure, detailOf } from './classify';
import { assertConfig } from './config';
import { computeCostMicros } from './cost';
import { GatewayError } from './errors';
import type {
  CallInput,
  CallResult,
  FailureCode,
  Gateway,
  GatewayConfig,
  ModelProvider,
  ProviderAnswer,
  ProviderFailureDetail,
  Readiness,
} from './types';

type SettleRecord = Parameters<typeof settle>[1];
type FailureResult = Extract<CallResult, { ok: false }>;
type SendOutcome =
  | { kind: 'answer'; answer: ProviderAnswer }
  | { kind: 'failure'; code: FailureCode | 'provider_aborted'; answered: boolean; detail?: ProviderFailureDetail };

const SERVED_STAGES: readonly string[] = ['improve', 'chat'];

const REQUEST_OVERHEAD_TOKENS = 64;

/** A BPE token is at least one byte, so UTF-8 bytes bound the input tokens from above. */
function inputBound(input: CallInput): number {
  return Math.max(input.estimatedInputTokens, Buffer.byteLength(input.prompt, 'utf8') + REQUEST_OVERHEAD_TOKENS);
}

function fail(code: FailureResult['code'], attempts: number, detail?: ProviderFailureDetail): CallResult {
  return { ok: false, code, attempts, ...(detail === undefined ? {} : { detail }) };
}

function ignore(): void {
  // Intentionally empty: swallows late rejections of abandoned promises.
}

function turnPart(input: CallInput): { turnIndex?: number } {
  return input.turnIndex === undefined ? {} : { turnIndex: input.turnIndex };
}

function assertStage(stage: string): void {
  if (!SERVED_STAGES.includes(stage)) {
    throw new GatewayError('stage_not_allowed', `stage "${stage}" is not served`);
  }
  try {
    defineStage({ name: stage, onUnknownOutcome: 'outcome-unknown' });
  } catch {
    throw new GatewayError('stage_not_allowed', `stage "${stage}" is declared with another policy`);
  }
}

function priceOf(config: GatewayConfig) {
  const price = config.prices[config.model];
  if (price === undefined) {
    throw new GatewayError('invalid_config', 'no price is configured for the model');
  }
  return price;
}

function isBudgetExceeded(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'code' in error && error.code === 'budget_exceeded'
  );
}

// Returns the ledger attempt number, or null when the cap refused the reservation.
async function reserveAttempt(
  config: GatewayConfig,
  input: CallInput,
  estimatedCostMicros: number,
): Promise<number | null> {
  try {
    const reserved = await config.fencedWrite(
      input.held,
      (tx) =>
        reserve(tx, {
          jobId: input.jobId,
          subjectId: input.subjectId,
          ...turnPart(input),
          stage: input.stage,
          estimatedCostMicros,
          capMicros: config.capMicros,
        }),
      { rows: 1 },
    );
    return reserved.attempt;
  } catch (error) {
    if (isBudgetExceeded(error)) return null;
    throw error;
  }
}

function abortError(): Error {
  return Object.assign(new Error('aborted'), { name: 'AbortError' });
}

function abortWatcher(signal: AbortSignal): { promise: Promise<never>; dispose: () => void } {
  let onAbort: () => void = ignore;
  const promise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  promise.catch(ignore);
  return { promise, dispose: () => signal.removeEventListener('abort', onAbort) };
}

/** PostgreSQL text and jsonb hold neither a NUL nor a lone surrogate. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const storableText = (text: string): string => text.replaceAll('\u0000', '').replace(LONE_SURROGATE, '�');

/**
 * What the provider said, in a form that a caller can keep. The one place it is made, before the answer is settled, kept
 * or handed on: the run that was paid for and a later replay of its stored answer see the same text and the same tool
 * arguments, so they decide the same way.
 */
function storable(answer: ProviderAnswer): ProviderAnswer {
  if (answer.kind !== 'completed') return answer;
  return {
    ...answer,
    text: storableText(answer.text),
    ...(answer.toolCalls === undefined
      ? {}
      : { toolCalls: answer.toolCalls.map((call) => ({ id: storableText(call.id), name: storableText(call.name), arguments: storableText(call.arguments) })) }),
  };
}

async function sendOnce(
  config: GatewayConfig,
  provider: ModelProvider,
  input: CallInput,
): Promise<SendOutcome> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, config.timeoutMs);
  const onCallerAbort = (): void => controller.abort();
  input.signal?.addEventListener('abort', onCallerAbort, { once: true });
  const watcher = abortWatcher(controller.signal);
  try {
    if (input.signal?.aborted === true) controller.abort();
    if (controller.signal.aborted) throw abortError();
    const pending = provider.complete(
      {
        model: config.model,
        prompt: input.prompt,
        maxOutputTokens: input.maxOutputTokens,
        ...(input.messages === undefined ? {} : { messages: input.messages }),
        ...(input.tools === undefined ? {} : { tools: input.tools }),
      },
      { signal: controller.signal, timeoutMs: config.timeoutMs },
    );
    pending.catch(ignore);
    return { kind: 'answer', answer: storable(await Promise.race([pending, watcher.promise])) };
  } catch (error) {
    const failure = classifyFailure(error, {
      callerAborted: input.signal?.aborted === true,
      timedOut,
    });
    const detail = detailOf(error);
    return { kind: 'failure', code: failure.code, answered: failure.answered, ...(detail === undefined ? {} : { detail }) };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onCallerAbort);
    watcher.dispose();
  }
}

function settleRecord(
  config: GatewayConfig,
  input: CallInput,
  attempt: number,
  outcome: SendOutcome,
): SettleRecord {
  const base = {
    jobId: input.jobId,
    subjectId: input.subjectId,
    ...turnPart(input),
    stage: input.stage,
    attempt,
  };
  if (outcome.kind === 'failure') {
    const failed = { ...base, status: 'error' as const, errorCode: outcome.code };
    // An HTTP answer costs nothing; a drop, timeout or abort has an unknown cost.
    return outcome.answered ? failed : { ...failed, model: config.model };
  }
  const answer = outcome.answer;
  if (answer.kind === 'completed') {
    const inputTokens = answer.usage?.inputTokens;
    const outputTokens = answer.usage?.outputTokens;
    return {
      ...base,
      status: 'success',
      model: config.model,
      ...(inputTokens === undefined ? {} : { tokensIn: inputTokens }),
      ...(outputTokens === undefined ? {} : { tokensOut: outputTokens }),
    };
  }
  // A refused or unusable 200 was still paid: keep the model and whatever token counts the provider reported.
  const unpaid = {
    ...base,
    status: 'error' as const,
    errorCode: (answer.kind === 'refused' ? 'provider_refused' : 'provider_invalid_request') as FailureCode,
    model: config.model,
  };
  const usage = answer.usage;
  return {
    ...unpaid,
    ...(usage?.inputTokens === undefined ? {} : { tokensIn: usage.inputTokens }),
    ...(usage?.outputTokens === undefined ? {} : { tokensOut: usage.outputTokens }),
  };
}

function settleAttempt(
  config: GatewayConfig,
  input: CallInput,
  attempt: number,
  outcome: SendOutcome,
): Promise<void> {
  const record = settleRecord(config, input, attempt, outcome);
  const store = input.inSettleTx;
  // Every answer the provider gave is paid for and final, a refusal as much as a completion: the caller keeps it in this
  // same write, so a delivery after a death between this write and the caller's own never asks again.
  const answered = outcome.kind === 'answer' ? outcome.answer : null;
  return config.fencedWrite(
    input.held,
    async (tx) => {
      await settle(tx, record, { prices: config.prices });
      if (store !== undefined && answered !== null) {
        await store(tx, {
          text: answered.kind === 'completed' ? answered.text : '',
          toolCalls: answered.kind === 'completed' ? answered.toolCalls ?? [] : [],
          usage: answered.usage ?? {},
          attempt,
          ...(answered.kind === 'refused' ? { failure: 'provider_refused' as const } : {}),
          ...(answered.kind === 'unusable' ? { failure: 'provider_invalid_request' as const } : {}),
        });
      }
    },
    { rows: store === undefined ? 1 : 2 },
  );
}

function waitBackoff(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0 || signal?.aborted === true) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

function isRetryable(code: FailureCode | 'provider_aborted'): boolean {
  return code === 'provider_unavailable' || code === 'provider_timeout';
}

async function runAttempts(
  config: GatewayConfig,
  provider: ModelProvider,
  input: CallInput,
): Promise<CallResult> {
  const price = priceOf(config);
  const estimate = computeCostMicros(price, inputBound(input), input.maxOutputTokens);
  let attempts = 0;
  for (;;) {
    const attempt = await reserveAttempt(config, input, estimate);
    if (attempt === null) return fail('budget_exceeded', attempts);
    attempts += 1;
    const outcome = await sendOnce(config, provider, input);
    await settleAttempt(config, input, attempt, outcome);
    if (outcome.kind === 'answer') {
      const answer = outcome.answer;
      if (answer.kind === 'refused') return fail('provider_refused', attempts);
      if (answer.kind === 'unusable') return fail('provider_invalid_request', attempts);
      return {
        ok: true,
        text: answer.text,
        toolCalls: answer.toolCalls ?? [],
        attempt,
        attempts,
        usage: answer.usage ?? {},
        costMicros: priceCost(price, answer.usage?.inputTokens, answer.usage?.outputTokens),
      };
    }
    if (!isRetryable(outcome.code) || attempts > config.retries) {
      return fail(outcome.code, attempts, outcome.detail);
    }
    await waitBackoff(config.backoffMs, input.signal);
    if (input.signal?.aborted === true) return fail('provider_aborted', attempts);
  }
}

export function createGateway(config: GatewayConfig): Gateway {
  assertConfig(config);
  const readiness = (): Readiness =>
    config.provider === null
      ? { model_provider: { status: 'degraded', error: 'provider_not_configured' } }
      : { model_provider: { status: 'ok' } };
  const complete = async (input: CallInput): Promise<CallResult> => {
    assertStage(input.stage);
    const provider = config.provider;
    if (provider === null) return fail('provider_not_configured', 0);
    if (input.signal?.aborted === true) return fail('provider_aborted', 0);
    return runAttempts(config, provider, input);
  };
  return { complete, readiness };
}
