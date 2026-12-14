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
