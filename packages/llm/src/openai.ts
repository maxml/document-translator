import OpenAI from 'openai';
import { APIError, APIUserAbortError, APIConnectionTimeoutError } from 'openai';

import type { ModelProvider, ProviderRequest, ProviderOptions, ProviderAnswer } from './types';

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

      const response = await (async () => {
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
          throw toProviderError(error, signal);
        }
      })();

      const choice = response.choices[0];
      if (!choice) {
        throw new Error('provider answer is incomplete');
      }

      const usage = response.usage;
      const isRefused =
        (typeof choice.message.refusal === 'string' && choice.message.refusal.length > 0) ||
        choice.finish_reason === 'content_filter';

      if (isRefused) {
        if (usage) {
          return {
            kind: 'refused',
            usage: {
              inputTokens: usage.prompt_tokens,
              outputTokens: usage.completion_tokens,
            },
          };
        }
        return { kind: 'refused' };
      }

      if (!usage) {
        return { kind: 'completed', text: choice.message.content ?? '' };
      }

      return {
        kind: 'completed',
        text: choice.message.content ?? '',
        usage: {
          ...(typeof usage.prompt_tokens === 'number' ? { inputTokens: usage.prompt_tokens } : {}),
          ...(typeof usage.completion_tokens === 'number' ? { outputTokens: usage.completion_tokens } : {}),
        },
      };
    },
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
