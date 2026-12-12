import { Usage } from '@openai/agents';
import type { AgentInputItem, AgentOutputItem, Model, ModelRequest, ModelResponse } from '@openai/agents';
import type { FencedTx } from '@document-translator/ledger';
import type { ChatMessage, CompletedCall, Gateway, ProviderFailureDetail, ToolCall, ToolSpec, TokenUsage } from '../types';

/** The turn of a model call as it is stored and replayed: what the provider answered, nothing the provider did not. */
export interface StoredTurn {
  text: string;
  toolCalls: ToolCall[];
  usage: Partial<TokenUsage>;
  /** A paid refusal or unusable answer: replayed as the same failure, never asked again. */
  failure?: 'provider_refused' | 'provider_invalid_request';
}

export type ModelFailureCode =
  | 'provider_unavailable' | 'provider_timeout' | 'provider_quota' | 'provider_invalid_request' | 'provider_refused'
  | 'provider_not_configured' | 'budget_exceeded' | 'provider_aborted';

/** Thrown out of the model when the gateway did not give an answer; the caller reads `code`. */
export class ModelCallFailed extends Error {
  readonly code: ModelFailureCode;
  /** The provider's HTTP status and error code, type and param when it refused the request; never a message. */
  readonly detail: ProviderFailureDetail | undefined;
  constructor(code: ModelFailureCode, detail?: ProviderFailureDetail) {
    super(`model call failed: ${code}`);
    this.name = 'ModelCallFailed';
    this.code = code;
    this.detail = detail;
  }
}

export interface GatewayModelOptions {
  gateway: Gateway;
  /** The held queue attempt; the gateway writes the ledger only through its fenced write. */
  held: unknown;
  jobId: string;
  subjectId: string;
  stage: string;
  maxOutputTokens: number;
  signal?: AbortSignal;
  /** A turn that was already paid and stored; it is replayed and no request leaves the process. */
  replay?: (turn: number) => StoredTurn | undefined;
  /** Stores a new turn in the same fenced write that settles its call. */
  store?: (tx: FencedTx, turn: number, call: CompletedCall) => Promise<void>;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part: { type?: string; text?: string; refusal?: string }) =>
      part.type === 'input_text' || part.type === 'output_text' ? (part.text ?? '') : '')
    .join('');
}

function outputText(output: unknown): string {
  if (typeof output === 'string') return output;
  if (Array.isArray(output)) return textOf(output);
  const record = output as { type?: string; text?: string } | null;
  return record !== null && typeof record === 'object' && record.type === 'text' ? (record.text ?? '') : '';
}

/** The chat form of what the SDK runner hands to a model: items in, messages out. */
export function toMessages(request: ModelRequest): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (request.systemInstructions !== undefined && request.systemInstructions !== '') {
    messages.push({ role: 'system', content: request.systemInstructions });
  }
  if (typeof request.input === 'string') {
    messages.push({ role: 'user', content: request.input });
    return messages;
  }
  let open: Extract<ChatMessage, { role: 'assistant' }> | null = null;
  for (const item of request.input as AgentInputItem[]) {
    if (item.type === 'function_call') {
      if (open === null) {
        open = { role: 'assistant', content: null, toolCalls: [] };
        messages.push(open);
      }
      open.toolCalls = [...(open.toolCalls ?? []), { id: item.callId, name: item.name, arguments: item.arguments }];
      continue;
    }
    open = null;
    if (item.type === 'function_call_result') {
      messages.push({ role: 'tool', content: outputText(item.output), toolCallId: item.callId });
    } else if (item.type === undefined || item.type === 'message') {
      const role = (item as { role: string }).role;
      const content = textOf((item as { content: unknown }).content);
      if (role === 'assistant') {
        open = { role: 'assistant', content, toolCalls: [] };
        messages.push(open);
      } else if (role === 'system') {
        messages.push({ role: 'system', content });
      } else {
        messages.push({ role: 'user', content });
      }
    }
  }
  return messages;
}

function toolSpecs(request: ModelRequest): ToolSpec[] {
  const specs: ToolSpec[] = [];
  for (const tool of request.tools) {
    if (tool.type === 'function') {
      specs.push({ name: tool.name, description: tool.description, parameters: tool.parameters as Record<string, unknown> });
    }
  }
  return specs;
}

function toResponse(turn: StoredTurn): ModelResponse {
  const output: AgentOutputItem[] = [];
  if (turn.text !== '' || turn.toolCalls.length === 0) {
    output.push({
      type: 'message',
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text: turn.text }],
    });
  }
  for (const call of turn.toolCalls) {
    output.push({ type: 'function_call', callId: call.id, name: call.name, arguments: call.arguments, status: 'completed' });
  }
  const inputTokens = turn.usage.inputTokens ?? 0;
  const outputTokens = turn.usage.outputTokens ?? 0;
  return { output, usage: new Usage({ requests: 1, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens }) };
}

/**
 * The model of the Agents SDK that this package offers. Every request of an agent run goes through the gateway, so it
 * is reserved, priced, capped and settled like any other call; the SDK has no client of its own here. Turn k of a run
 * is logical call k of the subject: a turn that was stored is replayed from the store and sends nothing.
 */
export function createGatewayModel(options: GatewayModelOptions): Model {
  let turn = 0;
  return {
    async getResponse(request: ModelRequest): Promise<ModelResponse> {
      const index = turn;
      turn += 1;
      const stored = options.replay?.(index);
      if (stored !== undefined) {
        if (stored.failure !== undefined) throw new ModelCallFailed(stored.failure);
        return toResponse(stored);
      }
      const messages = toMessages(request);
      const tools = toolSpecs(request);
      const prompt = JSON.stringify({ messages, tools });
      const signal = request.signal ?? options.signal;
      const store = options.store;
      const result = await options.gateway.complete({
        held: options.held,
        jobId: options.jobId,
        subjectId: options.subjectId,
        turnIndex: index,
        stage: options.stage,
        prompt,
        estimatedInputTokens: Math.ceil(prompt.length / 3),
        maxOutputTokens: options.maxOutputTokens,
        messages,
        tools,
        ...(signal === undefined ? {} : { signal }),
        ...(store === undefined ? {} : { inSettleTx: (tx: FencedTx, call: CompletedCall) => store(tx, index, call) }),
      });
      if (!result.ok) throw new ModelCallFailed(result.code, result.detail);
      return toResponse({ text: result.text, toolCalls: result.toolCalls, usage: result.usage });
    },
    getStreamedResponse(): never {
      throw new Error('streaming is not offered by the gateway model');
    },
  };
}
