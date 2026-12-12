import { describe, expect, it } from 'vitest';
import { retryDelayMs } from './useJobPolling';

describe('the pause before the next ask after a failure', () => {
  it('grows with the failures and stops growing at ten seconds', () => {
    expect(retryDelayMs(1, 1500)).toBe(3000);
    expect(retryDelayMs(2, 1500)).toBe(6000);
    expect(retryDelayMs(10, 1500)).toBe(10_000);
  });

  it('is never shorter than the Retry-After the server gave, even above thirty seconds', () => {
    expect(retryDelayMs(1, 1500, 2)).toBe(3000);
    expect(retryDelayMs(1, 1500, 60)).toBe(60_000);
    expect(retryDelayMs(1, 1500, 120)).toBe(120_000);
  });

  it('is bounded: an absurd Retry-After is not obeyed past five minutes', () => {
    expect(retryDelayMs(1, 1500, 100_000)).toBe(300_000);
  });
});
