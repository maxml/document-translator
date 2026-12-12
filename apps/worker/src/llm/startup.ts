import { defineStage } from '@document-translator/ledger';
import { llmSlice, loadDeadlines, readSlice } from '@document-translator/config';
import { createGateway, createOpenAiProvider, MODEL_PRICES } from '@document-translator/llm';
import type { Gateway } from '@document-translator/llm';

export const order = 20;

export interface LlmSettings {
  model: string;
  capMicros: number;
  timeoutMs: number;
  retries: number;
  backoffMs: number;
  apiKey: string | null;
}

type FencedWriter = Parameters<typeof createGateway>[0]['fencedWrite'];

let fence: FencedWriter | null = null;
let gateway: Gateway | null = null;

export function llmSettings(env: Record<string, string | undefined>): LlmSettings {
  const { base } = loadDeadlines(env);
  const { LLM_MODEL, LLM_JOB_CAP_MICROS } = readSlice(llmSlice, env);
  const apiKey = env.OPENAI_API_KEY?.trim() || null;

  return {
    model: LLM_MODEL,
    capMicros: LLM_JOB_CAP_MICROS,
    timeoutMs: base.PROVIDER_TIMEOUT_S * 1000,
    retries: base.PROVIDER_RETRIES,
    backoffMs: base.PROVIDER_BACKOFF_S * 1000,
    apiKey,
  };
}

export function bindFencedWrite(write: FencedWriter): void {
  fence = write;
}

export function getGateway(): Gateway {
  if (gateway === null) {
    throw new Error('the llm start-up hook has not run');
  }

  return gateway;
}

/** The gateway when the start-up hook has built it; null in a worker started without the hook. */
export function currentGateway(): Gateway | null {
  return gateway;
}

export async function run(): Promise<void> {
  const settings = llmSettings(process.env);

  defineStage({ name: 'improve', onUnknownOutcome: 'outcome-unknown' });
  defineStage({ name: 'chat', onUnknownOutcome: 'outcome-unknown' });

  const fencedWrite: FencedWriter = (held, fn, options) => {
    if (fence === null) {
      throw new Error('the fenced write is not bound');
    }

    return fence(held, fn, options);
  };

  gateway = createGateway({
    provider:
      settings.apiKey === null
        ? null
        : createOpenAiProvider({ apiKey: settings.apiKey }),
    fencedWrite,
    model: settings.model,
    prices: MODEL_PRICES,
    capMicros: settings.capMicros,
    timeoutMs: settings.timeoutMs,
    retries: settings.retries,
    backoffMs: settings.backoffMs,
  });
}
