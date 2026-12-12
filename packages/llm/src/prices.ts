// Standard text-token prices in micro-dollars per million tokens, copied from the provider's published
// pricing page (https://developers.openai.com/api/docs/pricing, read on 2026-12-12): gpt-6-luna is
// $0.10 per million input tokens and $0.50 per million output tokens. Add a model here only with its published price.
export const MODEL_PRICES: Readonly<Record<string, { inputMicrosPerMillion: number; outputMicrosPerMillion: number }>> = {
  'gpt-6-luna': { inputMicrosPerMillion: 100000, outputMicrosPerMillion: 500000 },
};
