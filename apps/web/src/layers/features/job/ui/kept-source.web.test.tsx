// C-1, web door. Goes to apps/web/src/layers/features/job/ui/kept-source.web.test.tsx
// Property: a succeeded view with low_confidence_count > 0 names the count and says that those blocks stayed in the
// source language, whatever low_confidence is; a job with nothing kept says nothing of the kind.
import { render, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { Text } from '@document-translator/ui';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, jobStatus } from '@/test/msw/handlers';
import { JobStatusView, KEPT_SHOWN_CHARS, KEPT_SHOWN_ITEMS } from './JobStatusView';

const ID = '0b1f8f0e-5f1a-4c52-9f3e-6a0d6f1d2c11';

type Kept = { items: Array<{ text: string; truncated: boolean }>; omitted: number } | null;

function answer(lowConfidence: boolean, count: number, keptStrings: Kept = null): void {
  server.use(
    http.get(`${API}/jobs/${ID}`, () =>
      HttpResponse.json(
        jobStatus({
          id: ID, state: 'succeeded', percent: 100, source_language: 'en', source_language_origin: 'user',
          low_confidence: lowConfidence, low_confidence_count: count, kept_strings: keptStrings,
        }),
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
    expect(screen.queryByRole('region', { name: /stayed in the source language/ })).not.toBeInTheDocument();
  });
});

describe('a finished PDF job says how many flagged parts the model never saw', () => {
  const serve = (flagged_not_sent: { count: number; reasons: Record<string, number> } | null): void => {
    server.use(
      http.get(`${API}/jobs/${ID}`, () =>
        HttpResponse.json(jobStatus({ id: ID, state: 'succeeded', percent: 100, source_language: 'en', source_language_origin: 'user', flagged_not_sent })),
      ),
    );
  };

  it('shows the count and the reasons, and that those parts stay as the machine wrote them', async () => {
    serve({ count: 39, reasons: { slots_busy: 38, run_budget: 1 } });
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    await screen.findByText('Some flagged parts were not repaired by the model');
    const text = pageText();
    expect(text).toContain('39 parts flagged by the automatic check were not sent to the language model');
    expect(text).toContain('38: no repair slot was free before the repair time ran out');
    expect(text).toContain('1: the repair time of the run had run out');
    // A reason of a Markdown or key-less job reads in words too, never as a code.
    expect(text).not.toContain('step_failed');
    expect(text).toContain('translated sentence by sentence or left in the source language');
    expect(text).not.toContain('machine translation wrote');
  });

  it('names the reasons of a job that had no model key or a failed step in words', async () => {
    serve({ count: 3, reasons: { provider_not_configured: 2, step_error: 1 } });
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    await screen.findByText('Some flagged parts were not repaired by the model');
    expect(pageText()).toContain('2: no model key is configured');
    expect(pageText()).toContain('1: the repair step failed before any request');
  });

  it('shows nothing of the kind when every flagged part was sent, or the job has no count', async () => {
    for (const none of [{ count: 0, reasons: {} }, null]) {
      serve(none);
      const { unmount } = renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
      await screen.findByText('Your translation is ready');
      expect(screen.queryByText('Some flagged parts were not repaired by the model')).not.toBeInTheDocument();
      unmount();
    }
  });
});

describe('a finished PDF job lists which parts stayed in the source language', () => {
  const texts = Array.from({ length: KEPT_SHOWN_ITEMS + 2 }, (_v, i) => `Kept sentence number ${i}.`);

  it('names the first parts beside the note, and says how many more there are', async () => {
    answer(false, texts.length + 3, { items: texts.map((text) => ({ text, truncated: false })), omitted: 3 });
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    const region = await screen.findByRole('region', { name: 'Parts of the text that stayed in the source language:' });
    const listed = within(region).getAllByRole('listitem').map((item) => item.textContent);
    expect(listed).toEqual(texts.slice(0, KEPT_SHOWN_ITEMS));
    expect(within(region).getByText(`And ${texts.length + 3 - KEPT_SHOWN_ITEMS} more parts not listed here.`)).toBeInTheDocument();
    // The note with the count stays.
    expect(screen.getByText(new RegExp(`${texts.length + 3} parts of the text could not be translated`))).toBeInTheDocument();
  });

  it('cuts a long part and marks it, and marks a part the service already cut', async () => {
    const long = `${'a'.repeat(KEPT_SHOWN_CHARS)}TAIL`;
    answer(true, 2, { items: [{ text: long, truncated: false }, { text: 'Cut by the service', truncated: true }], omitted: 0 });
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    const region = await screen.findByRole('region', { name: /stayed in the source language/ });
    const [first, second] = within(region).getAllByRole('listitem').map((item) => item.textContent);
    expect(first).toBe(`${'a'.repeat(KEPT_SHOWN_CHARS)}... (shortened)`);
    expect(second).toBe('Cut by the service... (shortened)');
    expect(within(region).queryByText(/more parts? not listed/)).not.toBeInTheDocument();
  });

  it('marks a shortened part with the Text element of the interface package, not an element of its own', async () => {
    answer(true, 1, { items: [{ text: 'Cut by the service', truncated: true }], omitted: 0 });
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    const region = await screen.findByRole('region', { name: /stayed in the source language/ });
    const [item] = within(region).getAllByRole('listitem');
    const mark = within(item!).getByText('(shortened)');
    const reference = render(<Text variant="muted" className="inline">{' (shortened)'}</Text>).container.firstElementChild!;
    expect(mark.tagName).toBe(reference.tagName);
    expect(mark.className).toBe(reference.className);
    expect(item!.querySelector('span')).toBeNull();
  });

  it('shows no list for a job without one (a Markdown job)', async () => {
    answer(false, 2, null);
    renderWithClient(<JobStatusView id={ID} intervalMs={20} />);
    await screen.findByText('Your translation is ready');
    expect(screen.queryByRole('region', { name: /stayed in the source language/ })).not.toBeInTheDocument();
  });
});
