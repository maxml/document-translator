import type { ModelPrice } from '@document-translator/ledger';
import type { FencedTx } from '@document-translator/ledger';
export type { ModelPrice };
export interface TokenUsage { inputTokens: number; outputTokens: number }
/** One function call the model asked for; `arguments` is the JSON text the model wrote. */
export interface ToolCall { id: string; name: string; arguments: string }
/** A function the model may call; `parameters` is a JSON schema. */
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; content: string; toolCallId: string };
/** `messages` and `tools` are the chat form of a request; without them the provider sends `prompt` as one user message. */
export interface ProviderRequest { model: string; prompt: string; maxOutputTokens: number; messages?: ChatMessage[]; tools?: ToolSpec[] }
export interface ProviderOptions { signal: AbortSignal; timeoutMs: number }
export type ProviderAnswer =
  | { kind: 'completed'; text: string; usage?: Partial<TokenUsage>; toolCalls?: ToolCall[] }
  | { kind: 'refused'; usage?: Partial<TokenUsage> }
  // A 200 that carries no usable completion: terminal, never retried; usage is what the provider billed.
  | { kind: 'unusable'; usage?: Partial<TokenUsage> };
export interface ModelProvider { complete(request: ProviderRequest, options: ProviderOptions): Promise<ProviderAnswer> }
/**
 * What the provider said about a refused request, in short strings only: the HTTP status and the error `code`, `type` and
 * `param` of its error object, and `message`: the first line of the provider's message about a refused parameter, at
 * most 200 characters, only when it repeats nothing the request carried. Never a header, never the key.
 */
export interface ProviderFailureDetail { status: number; code?: string; type?: string; param?: string; message?: string }
export type FailureCode = 'provider_unavailable' | 'provider_timeout' | 'provider_quota' | 'provider_invalid_request' | 'provider_refused';
export type FencedWrite = <T>(held: unknown, fn: (tx: FencedTx) => Promise<T>, options: { rows: number }) => Promise<T>;
export interface GatewayConfig { provider: ModelProvider | null; fencedWrite: FencedWrite; model: string; prices: Record<string, ModelPrice>; capMicros: number; timeoutMs: number; retries: number; backoffMs: number }
/** What a caller stores in the same fenced write that settles a successful call (a stored turn, for example). */
export interface CompletedCall {
  text: string; toolCalls: ToolCall[]; usage: Partial<TokenUsage>; attempt: number;
  /** Set when the provider answered and the answer was a refusal or unusable: that outcome was paid for and is final. */
  failure?: 'provider_refused' | 'provider_invalid_request';
}
export interface CallInput {
  held: unknown; jobId: string; subjectId: string; turnIndex?: number; stage: string; prompt: string;
  estimatedInputTokens: number; maxOutputTokens: number; signal?: AbortSignal;
  messages?: ChatMessage[]; tools?: ToolSpec[];
  /** Runs inside the fenced write of the success settlement, so the stored turn and the paid call commit together. */
  inSettleTx?: (tx: FencedTx, call: CompletedCall) => Promise<void>;
}
export type CallResult =
  | { ok: true; text: string; toolCalls: ToolCall[]; attempt: number; attempts: number; usage: Partial<TokenUsage>; costMicros: number | null }
  | { ok: false; code: FailureCode | 'provider_not_configured' | 'budget_exceeded' | 'provider_aborted'; attempts: number; detail?: ProviderFailureDetail };
export type Readiness = { model_provider: { status: 'ok' } | { status: 'degraded'; error: 'provider_not_configured' } };
export interface Gateway { complete(input: CallInput): Promise<CallResult>; readiness(): Readiness }
