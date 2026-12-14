import type { ModelPrice } from '@document-translator/ledger';
import type { FencedTx } from '@document-translator/ledger';
export type { ModelPrice };
export interface TokenUsage { inputTokens: number; outputTokens: number }
export interface ProviderRequest { model: string; prompt: string; maxOutputTokens: number }
export interface ProviderOptions { signal: AbortSignal; timeoutMs: number }
export type ProviderAnswer =
  | { kind: 'completed'; text: string; usage?: Partial<TokenUsage> }
  | { kind: 'refused'; usage?: Partial<TokenUsage> }
  // A 200 that carries no usable completion: terminal, never retried; usage is what the provider billed.
  | { kind: 'unusable'; usage?: Partial<TokenUsage> };
export interface ModelProvider { complete(request: ProviderRequest, options: ProviderOptions): Promise<ProviderAnswer> }
export type FailureCode = 'provider_unavailable' | 'provider_timeout' | 'provider_quota' | 'provider_invalid_request' | 'provider_refused';
export type FencedWrite = <T>(held: unknown, fn: (tx: FencedTx) => Promise<T>, options: { rows: number }) => Promise<T>;
export interface GatewayConfig { provider: ModelProvider | null; fencedWrite: FencedWrite; model: string; prices: Record<string, ModelPrice>; capMicros: number; timeoutMs: number; retries: number; backoffMs: number }
export interface CallInput { held: unknown; jobId: string; subjectId: string; turnIndex?: number; stage: string; prompt: string; estimatedInputTokens: number; maxOutputTokens: number; signal?: AbortSignal }
export type CallResult =
  | { ok: true; text: string; attempt: number; attempts: number; usage: Partial<TokenUsage>; costMicros: number | null }
  | { ok: false; code: FailureCode | 'provider_not_configured' | 'budget_exceeded' | 'provider_aborted'; attempts: number };
export type Readiness = { model_provider: { status: 'ok' } | { status: 'degraded'; error: 'provider_not_configured' } };
export interface Gateway { complete(input: CallInput): Promise<CallResult>; readiness(): Readiness }
