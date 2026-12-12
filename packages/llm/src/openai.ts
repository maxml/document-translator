import OpenAI from 'openai';
import { APIError, APIUserAbortError, APIConnectionTimeoutError } from 'openai';

import type { ModelProvider, ProviderRequest, ProviderOptions, ProviderAnswer, TokenUsage, ToolCall } from './types';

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
              messages: chatMessages(request),
              max_completion_tokens: request.maxOutputTokens,
              ...(request.tools === undefined || request.tools.length === 0
                ? {}
                : {
                    tools: request.tools.map((tool) => ({
                      type: 'function' as const,
                      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
                    })),
                  }),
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

type ChatParam = Parameters<OpenAI['chat']['completions']['create']>[0]['messages'][number];

function chatMessages(request: ProviderRequest): ChatParam[] {
  if (request.messages === undefined) return [{ role: 'user', content: request.prompt }];
  return request.messages.map((message): ChatParam => {
    if (message.role === 'tool') return { role: 'tool', content: message.content, tool_call_id: message.toolCallId };
    if (message.role === 'assistant') {
      const calls = message.toolCalls ?? [];
      return {
        role: 'assistant',
        content: message.content,
        ...(calls.length === 0
          ? {}
          : {
              tool_calls: calls.map((call) => ({
                id: call.id,
                type: 'function' as const,
                function: { name: call.name, arguments: call.arguments },
              })),
            }),
      };
    }
    return { role: message.role, content: message.content };
  });
}

function toolCallsOf(value: unknown): ToolCall[] {
  if (!Array.isArray(value)) return [];
  const calls: ToolCall[] = [];
  for (const raw of value) {
    const call = asRecord(raw);
    const fn = asRecord(call?.function);
    if (typeof call?.id === 'string' && typeof fn?.name === 'string' && typeof fn.arguments === 'string') {
      calls.push({ id: call.id, name: fn.name, arguments: fn.arguments });
    }
  }
  return calls;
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

  const toolCalls = toolCallsOf(message.tool_calls);
  // An answer that only calls functions has no text; anything else without text is unusable.
  if (typeof message.content !== 'string' && toolCalls.length === 0) return unusable;
  const text = typeof message.content === 'string' ? message.content : '';
  return {
    kind: 'completed',
    text,
    ...(usage === undefined ? {} : { usage }),
    ...(toolCalls.length === 0 ? {} : { toolCalls }),
  };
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
    // The status and the error object's code, type and param travel on; the message, the headers and the body never do.
    return Object.assign(new Error('provider answered with status ' + error.status), {
      status: error.status,
      providerCode: error.code,
      providerType: error.type,
      providerParam: error.param,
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
