// Placeholder entry until the quality measurements choose the default model.
export const MODEL_PRICES: Readonly<Record<string, { inputMicrosPerMillion: number; outputMicrosPerMillion: number }>> = {
  'gpt-4.1-mini': { inputMicrosPerMillion: 400000, outputMicrosPerMillion: 1600000 },
};
