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

      const body = chatRequestBody(request);
      const response: unknown = await (async () => {
        try {
          return await client.chat.completions.create(body, {
            signal,
            timeout: timeoutMs,
            maxRetries: 0,
          });
        } catch (error: unknown) {
          // A 200 whose body does not parse is an answer, not a transport failure: it is never retried.
          if (error instanceof SyntaxError) return undefined;
          throw toProviderError(error, signal, body.messages);
        }
      })();

      return mapResponse(response);
    },
  };
}

type ChatBody = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
type ChatParam = ChatBody['messages'][number];

/**
 * The reasoning effort a model must be sent on chat completions when the request offers function tools. A model of
 * the GPT-6 family reasons at `medium` when the field is missing, and chat completions take function tools for it only
 * at `none` (https://developers.openai.com/api/docs/models/gpt-6-luna); without the field the provider refuses the
 * request with 400 on `reasoning_effort`.
 */
export const TOOL_REASONING_EFFORT: Readonly<Record<string, 'none'>> = {
  'gpt-6-luna': 'none',
};

/** The one place the chat completions body is built: every field the provider receives is set here. */
export function chatRequestBody(request: ProviderRequest): ChatBody {
  const tools = request.tools ?? [];
  const effort = tools.length === 0 ? undefined : TOOL_REASONING_EFFORT[request.model];
  return {
    model: request.model,
    messages: chatMessages(request),
    max_completion_tokens: request.maxOutputTokens,
    ...(tools.length === 0
      ? {}
      : {
          tools: tools.map((tool) => ({
            type: 'function' as const,
            function: { name: tool.name, description: tool.description, parameters: tool.parameters },
          })),
        }),
    ...(effort === undefined ? {} : { reasoning_effort: effort }),
  };
}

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

const MESSAGE_LIMIT = 200;
// A run this long that also occurs in what was sent counts as an echo of the request.
const ECHO_WINDOW = 16;
const SECRET_LIKE = /sk-[A-Za-z0-9_*-]/;

/** The texts of a request that can hold document content: everything but our own instructions. */
function sentTexts(messages: ChatParam[]): string[] {
  const texts: string[] = [];
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') continue;
    if (typeof message.content === 'string') texts.push(message.content);
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) if (call.type === 'function') texts.push(call.function.arguments);
    }
  }
  return texts;
}

function echoes(text: string, sent: string[]): boolean {
  for (const piece of sent) {
    if (piece.length === 0) continue;
    if (piece.length <= ECHO_WINDOW) {
      if (text.includes(piece)) return true;
      continue;
    }
    for (let start = 0; start + ECHO_WINDOW <= text.length; start += 1) {
      if (piece.includes(text.slice(start, start + ECHO_WINDOW))) return true;
    }
  }
  return false;
}

/**
 * The provider's own words about a refused request parameter, kept so that the next failure explains itself: only for
 * a 400 that names a parameter, only the first line, at most 200 characters, and never when any part of it repeats
 * what the request carried or looks like a key. Anything else gives no message.
 */
export function providerMessageOf(error: { status?: unknown; param?: unknown; error?: unknown }, messages: ChatParam[]): string | undefined {
  if (error.status !== 400 || typeof error.param !== 'string' || error.param === '') return undefined;
  const raw = (error.error as { message?: unknown } | null | undefined)?.message;
  if (typeof raw !== 'string') return undefined;
  const text = raw.split(/\r?\n/, 1)[0]!.trim().slice(0, MESSAGE_LIMIT);
  if (text === '' || SECRET_LIKE.test(text) || echoes(text, sentTexts(messages))) return undefined;
  return text;
}

function toProviderError(error: unknown, signal: AbortSignal, messages: ChatParam[]): Error {
  if (error instanceof APIError && typeof error.status === 'number') {
    // The status and the error object's code, type and param travel on, and the message only as providerMessageOf
    // keeps it; the headers and the body never do.
    const message = providerMessageOf(error, messages);
    return Object.assign(new Error('provider answered with status ' + error.status), {
      status: error.status,
      providerCode: error.code,
      providerType: error.type,
      providerParam: error.param,
      ...(message === undefined ? {} : { providerMessage: message }),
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
