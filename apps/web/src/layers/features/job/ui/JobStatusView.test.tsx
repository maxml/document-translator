import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { errorText } from '@document-translator/shared-types';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, jobStatus, problem, type JobFixture } from '@/test/msw/handlers';
import { JobStatusView } from './JobStatusView';

const saveFile = vi.fn();
vi.mock('@/layers/shared/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/layers/shared/lib')>()),
  saveFile: (...args: unknown[]) => saveFile(...args),
}));

const FAST = 20;
const ID = '0b1f8f0e-5f1a-4c52-9f3e-6a0d6f1d2c11';

/** The API's answers to the status route, one per request; the last one repeats. */
function script(...steps: (JobFixture | 'offline' | Response)[]) {
  let calls = 0;
  server.use(
    http.get(`${API}/jobs/${ID}`, () => {
      const step = steps[Math.min(calls, steps.length - 1)];
      calls += 1;
      if (step === 'offline') return HttpResponse.error();
      if (step instanceof Response) return step;
      return HttpResponse.json(jobStatus(step as JobFixture));
    }),
  );
  return () => calls;
}

const job = (fixture: Omit<JobFixture, 'id'>): JobFixture => ({ id: ID, ...fixture });

beforeEach(() => saveFile.mockClear());

describe('progress', () => {
  it('shows a running job as a progress bar with the parts done, and moves on to the result when it is done', async () => {
    script(
      job({ state: 'queued' }),
      job({ state: 'running', percent: 50, units: { done: 2, dead: 0, total: 4 } }),
      job({ state: 'succeeded', percent: 100, units: { done: 4, dead: 0, total: 4 }, source_language: 'de', source_language_origin: 'detected' }),
    );
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('Waiting for a free worker')).toBeInTheDocument();
    const bar = await screen.findByRole('progressbar');
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '50'));
    expect(screen.getByText('2 of 4 parts translated.')).toBeInTheDocument();
    expect(await screen.findByText('Your translation is ready')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('keeps asking while the job runs and stops when it is finished', async () => {
    const calls = script(job({ state: 'running', percent: 10, units: { done: 1, dead: 0, total: 10 } }), job({ state: 'succeeded', percent: 100 }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    await screen.findByText('Your translation is ready');
    const after = calls();
    await new Promise((resolve) => setTimeout(resolve, FAST * 6));
    expect(calls()).toBe(after);
  });
});

describe('reload', () => {
  it('a page opened on the job id again carries on from the API record, with nothing kept in the browser', async () => {
    script(job({ state: 'running', percent: 60, units: { done: 3, dead: 0, total: 5 } }));
    const first = renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('3 of 5 parts translated.')).toBeInTheDocument();
    first.unmount();
    window.localStorage.clear();
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('3 of 5 parts translated.')).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('a reload after the job finished shows the result at once', async () => {
    script(job({ state: 'succeeded', percent: 100, source_language: 'en', source_language_origin: 'user' }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('Your translation is ready')).toBeInTheDocument();
    expect(screen.getByText('English (chosen by you)')).toBeInTheDocument();
  });
});

describe('a job in which every part stayed in the source language', () => {
  it('says plainly that nothing was translated and keeps the download as a secondary action', async () => {
    script(job({ state: 'succeeded', percent: 100, units: { done: 4, dead: 0, total: 4 }, low_confidence: true, low_confidence_count: 4 }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('Nothing was translated')).toBeInTheDocument();
    expect(screen.queryByText('Your translation is ready')).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/some parts/i);
    expect(screen.getByRole('button', { name: 'Download the original text as a file' })).toBeInTheDocument();
  });
});

describe('a job that gives no progress number (a PDF)', () => {
  it('shows a moving bar without a percentage and says what is going on in words', async () => {
    script(job({ state: 'running', percent: null, units: { done: 0, dead: 0, total: 0 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    const bar = await screen.findByRole('progressbar');
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(screen.getByText('Translating')).toBeInTheDocument();
    expect(screen.getByText(/working on the document/)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toContain('%');
  });

  it('with a growing total (percent null, 5 of 8 then 9 of 12) counts what is done and never claims the total', async () => {
    script(
      job({ state: 'running', percent: null, units: { done: 5, dead: 0, total: 8 } }),
      job({ state: 'running', percent: null, units: { done: 9, dead: 0, total: 12 } }),
    );
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('5 parts translated so far.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    expect(await screen.findByText('9 parts translated so far.')).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/of 8|of 12|%/);
  });

  it('shows the number as soon as the service gives one', async () => {
    script(job({ state: 'running', percent: 35, units: { done: 7, dead: 0, total: 20 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    const bar = await screen.findByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '35');
    expect(screen.getByText('35%')).toBeInTheDocument();
  });
});

describe('connection loss', () => {
  it('names the lost connection, keeps the last progress on screen, and recovers by itself', async () => {
    script(
      job({ state: 'running', percent: 40, units: { done: 2, dead: 0, total: 5 } }),
      'offline',
      'offline',
      job({ state: 'running', percent: 80, units: { done: 4, dead: 0, total: 5 } }),
      job({ state: 'succeeded', percent: 100 }),
    );
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('2 of 5 parts translated.')).toBeInTheDocument();
    expect(await screen.findByText('Connection to the service lost')).toBeInTheDocument();
    expect(screen.getByText('2 of 5 parts translated.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Connection to the service lost')).not.toBeInTheDocument());
    expect(await screen.findByText('Your translation is ready')).toBeInTheDocument();
  });

  it('a lost connection before the first answer shows the loss, not an empty page, and recovers', async () => {
    script('offline', job({ state: 'running', percent: 10, units: { done: 1, dead: 0, total: 10 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('Connection to the service lost')).toBeInTheDocument();
    expect(await screen.findByText('1 of 10 parts translated.')).toBeInTheDocument();
    expect(screen.queryByText('Connection to the service lost')).not.toBeInTheDocument();
  });

  it('a server error is shown with its own message and retried', async () => {
    script(problem('internal_error', 500), job({ state: 'running', percent: 10, units: { done: 1, dead: 0, total: 10 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText(errorText('internal_error')?.message ?? '')).toBeInTheDocument();
    expect(await screen.findByText('1 of 10 parts translated.')).toBeInTheDocument();
  });
});

describe('a refusal that passes', () => {
  it.each([
    [429, 'rate_limited'],
    [408, 'request_timeout'],
  ])('a %i while following the job keeps the progress and carries on when the API answers again', async (status, code) => {
    const running = job({ state: 'running', percent: 10, units: { done: 1, dead: 0, total: 10 } });
    script(running, problem(code, status, { headers: { 'retry-after': '1' } }), job({ state: 'succeeded', percent: 100 }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('1 of 10 parts translated.')).toBeInTheDocument();
    expect(await screen.findByText('Your translation is ready', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText('Start a new translation')).not.toBeInTheDocument();
  });
});

describe('a 503 while the database restarts', () => {
  it('shows the service as unavailable, keeps the progress, offers no sign in, and finishes when it answers again', async () => {
    script(
      job({ state: 'running', percent: 10, units: { done: 1, dead: 0, total: 10 } }),
      problem('intake_unavailable', 503),
      problem('intake_unavailable', 503),
      job({ state: 'succeeded', percent: 100 }),
    );
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText(errorText('intake_unavailable')?.message ?? '')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
    expect(await screen.findByText('Your translation is ready', undefined, { timeout: 4000 })).toBeInTheDocument();
  });
});

describe('a job that takes long', () => {
  it('says so, says the job keeps running on the server, and keeps the progress on screen', async () => {
    script(job({ state: 'running', percent: 5, units: { done: 0, dead: 0, total: 0 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} slowAfterMs={150} />);
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
    expect(await screen.findByText(/taking longer than usual/)).toBeInTheDocument();
    // No cause is named: an engine restart looks the same as a long document.
    expect(document.body.textContent ?? '').not.toMatch(/long document|normal for/i);
    expect(screen.getByText(/keeps running on the server/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });
});

describe('a job that failed', () => {
  it.each([
    'empty_document',
    'translation_output_failed',
    'unit_dead',
    'job_deadline_exceeded',
    'unsupported_type',
    'file_too_large',
    'engine_unavailable',
    'provider_quota',
    'storage_full',
  ])('shows the reason and the next step of %s', async (code) => {
    const text = errorText(code);
    expect(text, `${code} is in the catalogue`).toBeDefined();
    script(job({ state: 'failed', error_code: code, units: { done: 1, dead: 1, total: 3 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText(text?.message ?? '')).toBeInTheDocument();
    expect(screen.getByText(text?.next_step ?? '')).toBeInTheDocument();
    expect(screen.getByText(code)).toBeInTheDocument();
    expect(screen.getByText('1 of 3 parts could not be translated.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start a new translation' })).toHaveAttribute('href', '/en');
    expect(screen.queryByRole('button', { name: /download/i })).not.toBeInTheDocument();
  });

  it('a job that ran out of space while storing its result says the service is out of space, with no advice about a smaller file', async () => {
    script(job({ state: 'failed', error_code: 'storage_full', units: { done: 3, dead: 0, total: 3 } }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText(/does not have enough free space/)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/smaller file|report the document/i);
    expect(screen.getByText(/Try again later\./)).toBeInTheDocument();
  });

  it('a code the catalogue does not know is shown with its code, never as a generic failure', async () => {
    script(job({ state: 'failed', error_code: 'brand_new_failure' }));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('The service reported the error brand_new_failure.')).toBeInTheDocument();
    expect(screen.getByText('brand_new_failure')).toBeInTheDocument();
  });
});

describe('refusals while following the job', () => {
  it('a job of another account or a missing job says so and stops asking', async () => {
    const calls = script(problem('job_not_found', 404));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText(errorText('job_not_found')?.message ?? '')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, FAST * 5));
    expect(calls()).toBe(1);
    expect(screen.getByRole('link', { name: 'Start a new translation' })).toBeInTheDocument();
  });

  it('a signed out person is asked to sign in and comes back to this job', async () => {
    script(problem('unauthenticated', 401));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    const link = await screen.findByRole('link', { name: 'Sign in' });
    expect(link).toHaveAttribute('href', `/en/sign-in?next=${encodeURIComponent(`/en/jobs/${ID}`)}`);
  });
});

describe('the result', () => {
  const done = job({
    state: 'succeeded',
    percent: 100,
    source_language: 'uk',
    source_language_origin: 'detected',
    improved_blocks: 3,
    low_confidence: true,
    low_confidence_count: 2,
    kept_strings: { items: [{ text: 'Table 3: throughput per worker', truncated: false }], omitted: 1 },
  });

  it('shows the language and whether it was given or detected, the improved blocks and the low confidence warning', async () => {
    script(done);
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    expect(await screen.findByText('Ukrainian (detected automatically)')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('The translation has low confidence')).toBeInTheDocument();
    expect(screen.getByText(/2 parts of the text could not be translated and stay in the source language/)).toBeInTheDocument();
    // Beside the note, which parts those are: the listed one with its text, and the one not listed.
    const kept = screen.getByRole('region', { name: 'Parts of the text that stayed in the source language:' });
    expect(within(kept).getByRole('listitem')).toHaveTextContent('Table 3: throughput per worker');
    expect(within(kept).getByText('And 1 more part not listed here.')).toBeInTheDocument();
    // A code helps next to an error only: neither the success nor the warning prints one.
    expect(screen.queryByText('succeeded')).not.toBeInTheDocument();
    expect(screen.queryByText('low_confidence')).not.toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/block/i);
  });

  it('downloads the translated file under the name the API gives', async () => {
    script(done);
    server.use(
      http.get(`${API}/jobs/${ID}/output`, () =>
        new HttpResponse('# Привіт', {
          headers: { 'content-type': 'text/markdown', 'content-disposition': `attachment; filename="out.md"` },
        }),
      ),
    );
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Download translated file' }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    const [blob, name] = saveFile.mock.calls[0] as [Blob, string];
    expect(name).toBe('out.md');
    expect(await blob.text()).toBe('# Привіт');
  });

  it('a download that fails shows why, and a lost connection during it is named as one', async () => {
    script(done);
    server.use(http.get(`${API}/jobs/${ID}/output`, () => problem('output_not_ready', 409)));
    renderWithClient(<JobStatusView id={ID} intervalMs={FAST} />);
    const button = await screen.findByRole('button', { name: 'Download translated file' });
    await userEvent.setup().click(button);
    expect(await screen.findByText(errorText('output_not_ready')?.message ?? '')).toBeInTheDocument();
    server.use(http.get(`${API}/jobs/${ID}/output`, () => HttpResponse.error()));
    await userEvent.setup().click(button);
    expect(await screen.findByText('The connection to the service was lost.')).toBeInTheDocument();
    expect(saveFile).not.toHaveBeenCalled();
  });
});
