// C-1, web door. Goes to apps/web/src/layers/features/job/ui/kept-source.web.test.tsx
// Property: a succeeded view with low_confidence_count > 0 names the count and says that those blocks stayed in the
// source language, whatever low_confidence is; a job with nothing kept says nothing of the kind.
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, jobStatus } from '@/test/msw/handlers';
import { JobStatusView } from './JobStatusView';

const ID = '0b1f8f0e-5f1a-4c52-9f3e-6a0d6f1d2c11';

function answer(lowConfidence: boolean, count: number): void {
  server.use(
    http.get(`${API}/jobs/${ID}`, () =>
      HttpResponse.json(
        jobStatus({ id: ID, state: 'succeeded', percent: 100, source_language: 'en', source_language_origin: 'user', low_confidence: lowConfidence, low_confidence_count: count }),
      ),
    ),
  );
}

const pageText = (): string => (document.body.textContent ?? '').replace(/\s+/g, ' ');
const SOURCE_LANGUAGE_NOTE = /(source|original) language|not translated|untranslated/i;
/** The table row "Source language" is on every result page and is not the note this test looks for. */
const withoutTable = (): string => {
  const table = document.querySelector('table')?.textContent ?? '';
  return pageText().replace(table.replace(/\s+/g, ' '), ' ');
};

describe('a finished job says how many blocks stayed in the source language', () => {
  it.each([
    ['below the low-confidence share', false, 7],
    ['above the low-confidence share', true, 7],
  ])('%s', async (_name, lowConfidence, count) => {
    answer(lowConfidence, count);
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    await screen.findByText('Your translation is ready');
    // The alert title and its text sit side by side in the page text without a space, so no word boundary is assumed.
    expect(withoutTable()).toMatch(new RegExp(`(?<!\\d)${count}(?!\\d)`));
    expect(withoutTable()).toMatch(SOURCE_LANGUAGE_NOTE);
  });

  it('says nothing about kept blocks when none was kept', async () => {
    answer(false, 0);
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    await screen.findByText('Your translation is ready');
    expect(withoutTable()).not.toMatch(SOURCE_LANGUAGE_NOTE);
  });
});
