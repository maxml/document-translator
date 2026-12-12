import { describe, expect, it } from '@jest/globals';
import { acceptTranslation } from './accepted-translation';
import type { Rejection } from './accepted-translation';
import { acceptedTranslationMessages } from './errors';
import { input, uk } from './test-support';

const SOURCE = 'Set the limit to 1,250 requests per minute and open port 3000 on the 512 MB cache host.';
const LOST = uk('Vstanovit limit na 250 zapytiv za khvylynu i vidkrijte port 3000 na khosti keshu 512 MB.');
const REPAIRED = uk('Vstanovit limit na 1 250 zapytiv za khvylynu i vidkrijte port 3000 na khosti keshu 512 MB.');
const BREAKS_OTHER = uk('Vstanovit limit na 1 250 zapytiv za khvylynu i vidkrijte port 3000 na khosti keshu 512 ') + 'Mb' + uk('.');

function failure(text: string): Rejection {
  const result = acceptTranslation(input(SOURCE, text));
  if (result.ok) throw new Error('expected a rejection');
  return result;
}

describe('the failure names the lost and the added tokens and a repair is checked again', () => {
  it('lists per class what is missing and what was added, with the catalogue message', () => {
    const rejection = failure(LOST);
    expect(rejection.reason).toBe('numbers_changed');
    expect(rejection.tokens.numbers).toEqual({ missing: ['1,250'], added: ['250'] });
    expect(rejection.tokens.units).toBeUndefined();
    expect(rejection.message).toBe(acceptedTranslationMessages.numbers_changed.message);
    expect(rejection.next_step).toBe(acceptedTranslationMessages.numbers_changed.next_step);
    const both = failure(LOST.replace('512 MB', '512 Mb'));
    expect(both.reasons).toEqual(['numbers_changed', 'units_changed']);
    expect(both.tokens.units).toEqual({ missing: ['MB'], added: ['Mb'] });
  });

  it('accepts a repair that restores the token and refuses one that breaks another token', () => {
    const rejection = failure(LOST);
    const restored = rejection.retry(REPAIRED);
    expect(restored.ok).toBe(true);
    if (restored.ok) expect(restored.value.text).toBe(REPAIRED);
    const broken = rejection.retry(BREAKS_OTHER);
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.reason).toBe('units_changed');
      expect(broken.tokens.units).toEqual({ missing: ['MB'], added: ['Mb'] });
      expect(broken.tokens.numbers).toBeUndefined();
      // The new failure can be repaired again, again through the same check.
      expect(broken.retry(REPAIRED).ok).toBe(true);
    }
  });

  it('repairs against the original block, and a repair that is a different bad text is refused', () => {
    const rejection = failure(LOST);
    expect(rejection.retry('').ok).toBe(false);
    expect(rejection.retry(SOURCE).ok).toBe(false);
  });

  it('gives every reason code a message and a next step', () => {
    for (const [code, entry] of Object.entries(acceptedTranslationMessages)) {
      expect(entry.message.length).toBeGreaterThan(10);
      expect(entry.next_step.length).toBeGreaterThan(10);
      expect(code).toMatch(/^[a-z][a-z_]*$/);
    }
  });
});
