export type AnswerRefusalReason = 'language_name_list' | 'shared_tokens_missing';
export type HealthStatus = 'up' | 'degraded' | 'down';
export interface LanguageEntry {
  code: string;
  name: string;
  targets: string[];
}
export interface TranslateInput {
  text: string;
  format: 'text' | 'html';
  source: string;
  target: string;
  requestId: string;
}
export interface TranslateResult {
  text: string;
  engineId: 'libretranslate';
  engineVersion: string;
  billedChars: number;
}
export interface AnswerRefused {
  status: 'answer_refused';
  reason: AnswerRefusalReason;
}
export type DetectResult =
  | { status: 'detected'; language: string; confidence: number }
  | { status: 'undetermined' };
export interface HealthResult {
  status: HealthStatus;
}
export interface PairInput {
  source: string;
  target: string;
}
export interface EngineAdapter {
  translate(input: TranslateInput, signal: AbortSignal): Promise<TranslateResult | AnswerRefused>;
  detect(text: string, signal: AbortSignal): Promise<DetectResult>;
  languages(signal: AbortSignal): Promise<LanguageEntry[]>;
  checkPair(pair: PairInput, signal: AbortSignal): Promise<void>;
  health(signal: AbortSignal): Promise<HealthResult>;
}
export interface EngineAdapterOptions {
  baseUrl: string;
  imageDigest: string;
  /** The time of one call: every request it makes and every retry together. */
  timeoutMs: number;
  /**
   * How long after the start of a call its text may still be sent, first or again; the whole timeout when absent. The
   * rest of the timeout must be longer than the engine works on one request (`LT_TIMEOUT` of the engine container), so
   * that a call that timed out has left nothing running.
   */
  startWindowMs?: number;
  retries: number;
  modelsChecksum: string;
  now?: () => number;
}
