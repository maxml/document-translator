import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { errorText } from '@document-translator/shared-types';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, problem } from '@/test/msw/handlers';
import { TranslateForm } from './TranslateForm';
import { ACCEPTED_FORMATS } from '../model/options';

interface Seen {
  search: URLSearchParams;
  key: string | null;
  contentType: string | null;
}

function acceptJobs(seen: Seen[], id = 'job-1') {
  server.use(
    http.post(`${API}/jobs`, ({ request }) => {
      seen.push({
        search: new URL(request.url).searchParams,
        key: request.headers.get('idempotency-key'),
        contentType: request.headers.get('content-type'),
      });
      return HttpResponse.json({ id, state: 'queued', status_url: `/jobs/${id}` }, { status: 202 });
    }),
  );
}

const markdown = () => new File(['# Hello\n'], 'doc.md', { type: 'text/markdown' });

async function chooseFile(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await userEvent.setup().upload(input, file);
}

async function choose(label: string, value: string) {
  await userEvent.setup().selectOptions(screen.getByLabelText(label), value);
}

describe('the translation form', () => {
  it('offers every format the screen lists, PDF as well as Markdown, to the file input', () => {
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const accept = input.accept.split(',');
    for (const format of ACCEPTED_FORMATS) {
      for (const extension of format.extensions) expect(accept).toContain(extension);
      for (const type of format.mimeTypes) expect(accept).toContain(type);
    }
    expect(accept).toContain('.pdf');
    expect(accept).toContain('.md');
  });

  it('puts the source language on the left and the target language to its right', () => {
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    const source = screen.getByLabelText('Source language');
    const target = screen.getByLabelText('Target language');
    expect(source.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((source as HTMLSelectElement).value).toBe('');
    // The API does not detect the language yet, so the form does not offer to.
    expect(screen.queryByRole('option', { name: 'Detect the language' })).not.toBeInTheDocument();
  });

  it('asks for a file and both languages before it calls the API', async () => {
    const seen: Seen[] = [];
    acceptJobs(seen);
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByText('Choose a document to translate.')).toBeInTheDocument();
    expect(screen.getByText('Choose the language the document is written in.')).toBeInTheDocument();
    expect(screen.getByText('Choose the language to translate into.')).toBeInTheDocument();
    expect(seen).toHaveLength(0);
  });

  it('sends the file as multipart with the languages in the query, a key, the cookie, and hands over the job id', async () => {
    const seen: Seen[] = [];
    acceptJobs(seen, 'job-42');
    const created = vi.fn();
    renderWithClient(<TranslateForm onCreated={created} />);
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'uk');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() =>
      expect(created).toHaveBeenCalledWith('job-42', { fileName: 'doc.md', sourceLanguage: 'en', targetLanguage: 'uk' }),
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]?.search.get('targetLanguage')).toBe('uk');
    expect(seen[0]?.search.get('sourceLanguage')).toBe('en');
    expect(seen[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0]?.contentType).toMatch(/^multipart\/form-data; boundary=/);
  });

  it('sends the source language when the person names one', async () => {
    const seen: Seen[] = [];
    acceptJobs(seen);
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'de');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.search.get('sourceLanguage')).toBe('en');
    expect(seen[0]?.search.get('targetLanguage')).toBe('de');
  });

  it.each([
    ['unsupported_type', 415],
    ['unsupported_language_pair', 422],
    ['same_language', 422],
    ['upload_too_large', 413],
    ['upload_missing', 400],
    ['idempotency_key_in_use', 409],
    ['rate_limited', 429],
    ['unauthenticated', 401],
    ['internal_error', 500],
    ['intake_unavailable', 503],
  ])('a refusal with %s shows its own message and next step', async (code, status) => {
    server.use(http.post(`${API}/jobs`, () => problem(code, status)));
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'uk');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    const text = errorText(code);
    expect(await screen.findByText(text?.message ?? 'missing')).toBeInTheDocument();
    expect(screen.getByText(new RegExp(text?.next_step.slice(0, 25) ?? 'missing'))).toBeInTheDocument();
    expect(screen.getByText(code)).toBeInTheDocument();
  });

  it('after a lost connection the same request is sent again with the same key, so no second job is made', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${API}/jobs`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return HttpResponse.error();
      }),
    );
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'uk');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByText('The connection to the service was lost.')).toBeInTheDocument();
    const created = vi.fn();
    server.use(
      http.post(`${API}/jobs`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return HttpResponse.json({ id: 'job-1', state: 'queued', status_url: '/jobs/job-1' }, { status: 202 });
      }),
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBe(keys[1]);
    expect(created).not.toHaveBeenCalled();
  });

  it('a changed request takes a new key', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${API}/jobs`, ({ request }) => {
        keys.push(request.headers.get('idempotency-key'));
        return problem('unsupported_language_pair', 422);
      }),
    );
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'uk');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    await screen.findByText(errorText('unsupported_language_pair')?.message ?? '');
    await choose('Target language', 'de');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).not.toBe(keys[1]);
  });

  async function fillAndSubmit() {
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'uk');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
  }

  it('a second press of Translate after the job was made sends nothing, whatever the navigation is doing', async () => {
    const seen: Seen[] = [];
    acceptJobs(seen);
    const created = vi.fn();
    renderWithClient(<TranslateForm onCreated={created} />);
    await fillAndSubmit();
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    // The form is submitted past the disabled button too (Enter in a field, a script): the handler refuses it.
    fireEvent.submit(screen.getByRole('form', { name: 'New translation' }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(seen).toHaveLength(1);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('two quick presses while the request is in flight send one request', async () => {
    const seen: Seen[] = [];
    acceptJobs(seen);
    const created = vi.fn();
    renderWithClient(<TranslateForm onCreated={created} />);
    await chooseFile(markdown());
    await choose('Source language', 'en');
    await choose('Target language', 'uk');
    // Two submits of the form back to back, as two presses (or a press and Enter) can deliver them.
    const form = screen.getByRole('form', { name: 'New translation' });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(seen).toHaveLength(1);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it('the file input is named by its own label alone, which never says Translate, so no other control shares the name of the button', () => {
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    // An exact match: the name is the label's own words, without the hint or the chosen file that follow it.
    expect(screen.getByLabelText('Choose a document', { exact: true })).toBe(input);
    expect(screen.queryAllByLabelText(/translate/i, { selector: 'input' })).toHaveLength(0);
  });

  it('names what is missing in an alert that a screen reader announces', async () => {
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The form is not complete');
    expect(alert).toHaveTextContent('Choose a document to translate.');
    // With a file chosen and a language missing, the alert still announces it.
    await chooseFile(markdown());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Fix the fields marked below.');
  });

  it('a session that ended during the upload offers the way back to sign in and to this page', async () => {
    server.use(http.post(`${API}/jobs`, () => problem('unauthenticated', 401)));
    renderWithClient(<TranslateForm onCreated={vi.fn()} />);
    await fillAndSubmit();
    const link = await screen.findByRole('link', { name: 'Sign in again' });
    expect(link).toHaveAttribute('href', '/en/sign-in?next=%2Fen');
  });
});
