import type { ModelPrice } from './types';

function assertSafeNonNegative(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a safe integer >= 0`);
  }
}

/** Integer micro-dollars, rounded up, computed with BigInt to avoid float rounding. */
export function computeCostMicros(price: ModelPrice, inputTokens: number, outputTokens: number): number {
  assertSafeNonNegative(inputTokens, 'inputTokens');
  assertSafeNonNegative(outputTokens, 'outputTokens');
  assertSafeNonNegative(price.inputMicrosPerMillion, 'inputMicrosPerMillion');
  assertSafeNonNegative(price.outputMicrosPerMillion, 'outputMicrosPerMillion');
  const total =
    BigInt(inputTokens) * BigInt(price.inputMicrosPerMillion) +
    BigInt(outputTokens) * BigInt(price.outputMicrosPerMillion);
  const cost = (total + 999999n) / 1000000n;
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('cost exceeds the safe integer range');
  }
  return Number(cost);
}

/** Cost in micro-dollars, or null when a token count that the price depends on is missing. */
export function costOrNull(price: ModelPrice, inputTokens: number | undefined, outputTokens: number | undefined): number | null {
  if (inputTokens === undefined && price.inputMicrosPerMillion > 0) return null;
  if (outputTokens === undefined && price.outputMicrosPerMillion > 0) return null;
  return computeCostMicros(price, inputTokens ?? 0, outputTokens ?? 0);
}
