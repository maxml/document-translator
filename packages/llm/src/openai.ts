import OpenAI from 'openai';
import { APIError, APIUserAbortError, APIConnectionTimeoutError } from 'openai';

import type { ModelProvider, ProviderRequest, ProviderOptions, ProviderAnswer, TokenUsage } from './types';

export function createOpenAiProvider(options: { apiKey: string; baseUrl?: string }): ModelProvider {
  const client = new OpenAI({
    apiKey: options.apiKey,
    ...(options.baseUrl === undefined ? {} : { baseURL: options.baseUrl }),
    maxRetries: 0,
  });

  return {
    async complete(
      request: ProviderRequest,
      callOptions: ProviderOptions,
    ): Promise<ProviderAnswer> {
      const { signal, timeoutMs } = callOptions;

      const response: unknown = await (async () => {
        try {
          return await client.chat.completions.create(
            {
              model: request.model,
              messages: [{ role: 'user', content: request.prompt }],
              max_completion_tokens: request.maxOutputTokens,
            },
            {
              signal,
              timeout: timeoutMs,
              maxRetries: 0,
            },
          );
        } catch (error: unknown) {
          // A 200 whose body does not parse is an answer, not a transport failure: it is never retried.
          if (error instanceof SyntaxError) return undefined;
          throw toProviderError(error, signal);
        }
      })();

      return mapResponse(response);
    },
  };
}

// Choke point for every 200: the result is an answer (completed, refused, unusable); it is never a thrown error.
function mapResponse(response: unknown): ProviderAnswer {
  const body = asRecord(response);
  const usage = usageOf(body?.usage);
  const unusable: ProviderAnswer = usage === undefined ? { kind: 'unusable' } : { kind: 'unusable', usage };
  const choices = body?.choices;
  if (!Array.isArray(choices)) return unusable;
  const choice = asRecord(choices[0]);
  const message = asRecord(choice?.message);
  if (choice === undefined || message === undefined) return unusable;

  const isRefused =
    (typeof message.refusal === 'string' && message.refusal.length > 0) ||
    choice.finish_reason === 'content_filter';
  if (isRefused) return usage === undefined ? { kind: 'refused' } : { kind: 'refused', usage };

  if (typeof message.content !== 'string') return unusable;
  return usage === undefined
    ? { kind: 'completed', text: message.content }
    : { kind: 'completed', text: message.content, usage };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// A count that is not a finite non-negative integer is treated as missing, so the cost is unknown (NULL).
function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function usageOf(value: unknown): Partial<TokenUsage> | undefined {
  const raw = asRecord(value);
  if (raw === undefined) return undefined;
  const inputTokens = countOf(raw.prompt_tokens);
  const outputTokens = countOf(raw.completion_tokens);
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
  };
}

function toProviderError(error: unknown, signal: AbortSignal): Error {
  if (error instanceof APIError && typeof error.status === 'number') {
    return Object.assign(new Error('provider answered with status ' + error.status), {
      status: error.status,
    });
  }

  if (
    error instanceof APIUserAbortError ||
    error instanceof APIConnectionTimeoutError ||
    signal.aborted
  ) {
    return Object.assign(new Error('request aborted'), { name: 'AbortError' });
  }

  return Object.assign(new Error('provider connection failed'), {
    code: 'connection_failed',
  });
}
