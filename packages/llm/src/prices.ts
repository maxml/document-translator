// Standard text-token prices in micro-dollars per million tokens, copied from the provider's published
// pricing page (https://developers.openai.com/api/docs/pricing, read on 2026-12-11): gpt-4.1-mini is
// $0.40 per million input tokens and $1.60 per million output tokens. Add a model here only with its published price.
export const MODEL_PRICES: Readonly<Record<string, { inputMicrosPerMillion: number; outputMicrosPerMillion: number }>> = {
  'gpt-4.1-mini': { inputMicrosPerMillion: 400000, outputMicrosPerMillion: 1600000 },
};
