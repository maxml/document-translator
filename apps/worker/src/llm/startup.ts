import { defineStage } from '@document-translator/ledger';
import { llmSlice, loadDeadlines, readSlice } from '@document-translator/config';
import { createGateway, createOpenAiProvider, MODEL_PRICES } from '@document-translator/llm';
import { boundFencedWrite, setGateway } from './context';

export const order = 20;

export interface LlmSettings {
  model: string;
  capMicros: number;
  timeoutMs: number;
  retries: number;
  backoffMs: number;
  apiKey: string | null;
}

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

export async function run(): Promise<void> {
  const settings = llmSettings(process.env);

  defineStage({ name: 'improve', onUnknownOutcome: 'outcome-unknown' });
  defineStage({ name: 'chat', onUnknownOutcome: 'outcome-unknown' });

  setGateway(createGateway({
    provider:
      settings.apiKey === null
        ? null
        : createOpenAiProvider({ apiKey: settings.apiKey }),
    fencedWrite: boundFencedWrite,
    model: settings.model,
    prices: MODEL_PRICES,
    capMicros: settings.capMicros,
    timeoutMs: settings.timeoutMs,
    retries: settings.retries,
    backoffMs: settings.backoffMs,
  }));
}
