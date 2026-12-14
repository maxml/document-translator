// The pages of the screen prototype (docs/design/prototype) are the application itself: every page is the HTML that
// the real components of apps/web render in one state, and every state is reached the way a person reaches it, through
// the real API client against a mocked server. Nothing on a page is typed by hand.
//
//   npx vitest run src/test/prototype                       compares the rendered pages with the committed ones
//   PROTOTYPE_WRITE=1 npx vitest run src/test/prototype     writes them (and states.json and app.css)
//
// A stale page, a state that no longer renders what it did, or a code of docs/design/messages.json that the errors page
// lacks fails this suite. docs/design/prototype/check.mjs reads the result.
import fs from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RootDocument } from '@document-translator/ui';
import { errorText } from '@document-translator/shared-types';
import { renderWithClient } from '@/test/utils';
import { server } from '@/test/msw/server';
import { API, authProblem, jobStatus, problem, type JobFixture } from '@/test/msw/handlers';
import { ApiError } from '@/layers/shared/api';
import { FailureAlert } from '@/layers/shared/ui';
import { AppFrame, GuestFrame } from '@/layers/widgets/app-frame';
import { RequireSession } from '@/layers/features/auth';
import { JobStatusView } from '@/layers/features/job';
import { CredentialsForm } from '@/layers/features/auth/ui/CredentialsForm';
import { SignInPage } from '@/layers/views/sign-in';
import { RegisterPage } from '@/layers/views/register';
import { TranslatePage } from '@/layers/views/translate';
import { JobPage } from '@/layers/views/job';
import RouteError from '../../../app/[locale]/error';
import GlobalError from '../../../app/global-error';
import { PROTO, pageName, productHash, sha } from '../../../../../docs/design/prototype/lib.mjs';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/en',
}));

const remembered = vi.hoisted(() => ({ jobs: [] as unknown[] }));
vi.mock('@/layers/shared/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/layers/shared/lib')>()),
  recentJobs: () => Promise.resolve(remembered.jobs),
  recalledLanguages: () => Promise.resolve(undefined),
  rememberLanguages: () => Promise.resolve(),
  rememberJob: () => Promise.resolve(),
  forgetOtherAccounts: () => Promise.resolve(),
  forgetEverything: () => Promise.resolve(),
  forgetJob: () => Promise.resolve(),
  storeEpoch: () => 0,
  saveFile: () => undefined,
}));

const WRITE = process.env.PROTOTYPE_WRITE === '1';
const ROOT = path.resolve(process.cwd(), '../..');
const ID = '0b1f8f0e-5f1a-4c52-9f3e-6a0d6f1d2c11';
const EMAIL = 'olena@example.com';

const signedIn = () => http.get(`${API}/auth/me`, () => HttpResponse.json({ accountId: 'a1' }));
const never = async () => {
  await delay('infinite');
  return HttpResponse.json({});
};

// ------------------------------------------------------------------------------------------------ output

function emit(rel: string, content: string) {
  const full = path.join(ROOT, rel);
  if (WRITE) {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
    return;
  }
  const have = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '(missing)';
  expect(have === content, `${rel} is stale: run PROTOTYPE_WRITE=1 npx vitest run src/test/prototype in apps/web`).toBe(true);
}

const ROUTES: Array<[RegExp, string]> = [
  [/^\/en\/sign-in(\?.*)?$/, 'sign-in--default.html'],
  [/^\/en\/register$/, 'register--default.html'],
  [/^\/en\/jobs\/[^/?]+$/, 'job--running-percent.html'],
  [/^\/en$/, 'translate--empty.html'],
];

/** The application's links point to its routes; a page of the prototype points to the page of that route's first state. */
function relink(html: string): string {
  return html.replace(/href="([^"]*)"/g, (_all, href: string) => {
    const hit = ROUTES.find(([pattern]) => pattern.test(href));
    if (!hit) throw new Error(`the application links to ${href}, which no page of the prototype stands for`);
    return `href="${hit[1]}"`;
  });
}

/** A form control keeps what the person typed as a property, not an attribute: write it down before the HTML is read. */
function reflect(container: HTMLElement) {
  container.querySelectorAll('input').forEach((input) => {
    if (input.type !== 'file' && input.value !== '') input.setAttribute('value', input.value);
  });
  container.querySelectorAll('select').forEach((select) => {
    Array.from(select.options).forEach((option) => (option.selected ? option.setAttribute('selected', '') : option.removeAttribute('selected')));
  });
}

/** React numbers the ids of one document in the order it renders them; the pages renumber them per page. */
function renumber(html: string): string {
  const seen = new Map<string, string>();
  return html.replace(/«[^»]+»|_r_[0-9a-z]+_|:r[0-9a-z]+:/g, (id) => {
    if (!seen.has(id)) seen.set(id, `id${seen.size + 1}`);
    return seen.get(id) as string;
  });
}

const bar = (screenId: string, stateId: string) =>
  `<aside class="border-t border-border px-10 py-2 text-label text-fg-muted"><a class="underline" href="index.html">Prototype index</a> ${screenId} / ${stateId}</aside>`;

function document_(screenId: string, stateId: string, body: string): string {
  const shell = renderToStaticMarkup(<RootDocument lang="en">@@BODY@@</RootDocument>);
  const head = `<head><meta charset="utf-8"><title>${screenId} - ${stateId} - prototype</title><link rel="stylesheet" href="app.css"></head>`;
  return `<!doctype html>\n${shell.replace('<html lang="en">', `<html lang="en">${head}`).replace('@@BODY@@', `${body}${bar(screenId, stateId)}`)}\n`;
}

interface Recorded {
  screen: string;
  id: string;
  data: string;
  page: string;
  codes: string[];
  sha: string;
}
const recorded: Recorded[] = [];

function record(screenId: string, stateId: string, data: string, container: HTMLElement) {
  reflect(container);
  const codes = Array.from(container.querySelectorAll('[role="alert"] code, [role="status"] code')).map((c) => c.textContent ?? '');
  const page = pageName(screenId, stateId);
  const doc = document_(screenId, stateId, relink(renumber(container.innerHTML)));
  emit(`${PROTO}/${page}`, doc);
  recorded.push({ screen: screenId, id: stateId, data, page, codes: [...new Set(codes)].sort(), sha: sha(doc) });
}

function recordStatic(screenId: string, stateId: string, data: string, html: string) {
  const page = pageName(screenId, stateId);
  const codes = [...html.matchAll(/<code[^>]*>([a-z_0-9]+)<\/code>/g)].map((m) => m[1]);
  const doc = document_(screenId, stateId, relink(renumber(html)));
  emit(`${PROTO}/${page}`, doc);
  recorded.push({ screen: screenId, id: stateId, data, page, codes: [...new Set(codes)].sort(), sha: sha(doc) });
}

type Ready = () => Promise<unknown>;
function state(screenId: string, stateId: string, data: string, run: () => Promise<{ container: HTMLElement }>) {
  it(`${screenId}/${stateId}`, async () => {
    const { container } = await run();
    record(screenId, stateId, data, container);
  });
}

async function mount(ui: ReactElement, ready: Ready) {
  const view = renderWithClient(ui);
  await ready();
  return view;
}

beforeEach(() => {
  vi.restoreAllMocks();
  push.mockClear();
  remembered.jobs = [];
});

// ------------------------------------------------------------------------------------------------ helpers

const text = (value: string) => () => screen.findByText(value, { exact: false });
const alertText = (code: string) => text(errorText(code)?.message ?? code);

async function creds(button: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Email'), EMAIL);
  await user.type(screen.getByLabelText('Password'), 'correct horse');
  await user.click(screen.getByRole('button', { name: button }));
}

async function fillTranslate(fileName = 'лекція-про-мости.md', type = 'text/markdown') {
  await screen.findByText('Translate a document');
  const user = userEvent.setup();
  const file = new File(['#'.repeat(4300)], fileName, { type });
  await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);
  await user.selectOptions(screen.getByLabelText('Source language'), 'uk');
  await user.selectOptions(screen.getByLabelText('Target language'), 'en');
  return user;
}

async function translateRefused(response: () => Response | Promise<Response>, ready: Ready, fileName?: string, type?: string) {
  server.use(signedIn(), http.post(`${API}/jobs`, response));
  const view = renderWithClient(<TranslatePage />);
  const user = await fillTranslate(fileName, type);
  await user.click(screen.getByRole('button', { name: 'Translate' }));
  await ready();
  return view;
}

function script(...steps: Array<JobFixture | 'offline' | 'wait' | Response>) {
  let calls = 0;
  server.use(
    signedIn(),
    http.get(`${API}/jobs/${ID}`, async () => {
      const step = steps[Math.min(calls, steps.length - 1)];
      calls += 1;
      if (step === 'offline') return HttpResponse.error();
      if (step === 'wait') return never();
      if (step instanceof Response) return step;
      return HttpResponse.json(jobStatus(step as JobFixture));
    }),
  );
}
const job = (fixture: Omit<JobFixture, 'id'>): JobFixture => ({ id: ID, ...fixture });
const done = { done: 50, dead: 0, total: 50 };
const finished = (extra: Omit<JobFixture, 'id' | 'state'> = {}): JobFixture => job({ state: 'succeeded', percent: 100, units: done, source_language: 'uk', source_language_origin: 'user', ...extra });
async function jobScreen(steps: Parameters<typeof script>, ready: Ready) {
  script(...steps);
  return mount(<JobPage id={ID} />, ready);
}

const KEPT = [
  { text: 'Не забудьте перевірити посилання на джерела в кінці розділу.', truncated: false },
  { text: 'Подяка: вдячні всім, хто допоміг із записом лекції у Львові.', truncated: false },
  { text: `Запис «Київ, 2025» залишено без змін, бо це назва видання. ${'Довгий рядок, який не переклали. '.repeat(10)}`, truncated: false },
  { text: 'Цей уривок обрізала сама служба.', truncated: true },
];

// ------------------------------------------------------------------------------------------------ sign in, register

describe('sign in', () => {
  state('sign-in', 'default', 'Empty form with a link to Register.', () => mount(<SignInPage />, () => screen.findByLabelText('Email')));
  state('sign-in', 'incomplete', 'The form was sent with a field empty: a warning and a message under each field.', async () => {
    const view = await mount(<SignInPage />, () => screen.findByLabelText('Email'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText('Enter your email address.');
    return view;
  });
  state('sign-in', 'signing-in', 'The request is in flight: the button is busy.', async () => {
    server.use(http.post(`${API}/auth/session`, never));
    const view = await mount(<SignInPage />, () => screen.findByLabelText('Email'));
    await creds('Sign in');
    await screen.findByRole('button', { name: 'Sign in', busy: true });
    return view;
  });
  for (const [id, code, status, data, headers] of [
    ['refused', 'invalid_credentials', 401, 'The service refused the email and password.', {}],
    ['blocked', 'account_blocked', 403, 'The account is blocked: the message and next step where the request failed.', {}],
    ['rate-limited', 'rate_limited', 429, 'Too many attempts: the message, the next step and the wait the service asked for.', { 'retry-after': '30' }],
  ] as const) {
    state('sign-in', id, data, async () => {
      server.use(http.post(`${API}/auth/session`, () => authProblem(code, status, { ...headers })));
      const view = await mount(<SignInPage />, () => screen.findByLabelText('Email'));
      await creds('Sign in');
      await alertText(code)();
      return view;
    });
  }
  state('sign-in', 'connection-lost', 'The request got no answer: a warning, not an error.', async () => {
    server.use(http.post(`${API}/auth/session`, () => HttpResponse.error()));
    const view = await mount(<SignInPage />, () => screen.findByLabelText('Email'));
    await creds('Sign in');
    await screen.findByText('The connection to the service was lost.');
    return view;
  });
});

describe('register', () => {
  state('register', 'default', 'Empty form with a link to Sign in.', () => mount(<RegisterPage />, text('Create an account')));
  state('register', 'incomplete', 'A field left empty.', async () => {
    const view = await mount(<RegisterPage />, text('Create an account'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Register' }));
    await screen.findByText('Enter your email address.');
    return view;
  });
  state('register', 'registering', 'The request is in flight.', async () => {
    server.use(http.post(`${API}/auth/register`, never));
    const view = await mount(<RegisterPage />, text('Create an account'));
    await creds('Register');
    await screen.findByRole('button', { name: 'Register', busy: true });
    return view;
  });
  state('register', 'email-taken', 'The email is already registered.', async () => {
    server.use(http.post(`${API}/auth/register`, () => authProblem('email_taken', 409)));
    const view = await mount(<RegisterPage />, text('Create an account'));
    await creds('Register');
    await alertText('email_taken')();
    return view;
  });
  // The same form reached through the component on its own, as the page mounts it.
  state('register', 'form-only', 'The credentials form of the register page on its own.', () => mount(<CredentialsForm mode="register" />, text('Create an account')));
});

// ------------------------------------------------------------------------------------------------ translate

describe('translate', () => {
  state('translate', 'checking-session', 'The session is being checked; nothing else is shown.', () => {
    server.use(http.get(`${API}/auth/me`, never));
    return mount(<TranslatePage />, text('Checking your session...'));
  });
  state('translate', 'session-unreachable', 'The session check failed: the failure and a Try again button.', () => {
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json({ code: 'intake_unavailable', message: 'x' }, { status: 503 })));
    return mount(<TranslatePage />, () => screen.findByRole('button', { name: 'Try again' }));
  });
  state('translate', 'empty', 'The form with nothing chosen. The source language field is on the left, the target language on the right.', () => {
    server.use(signedIn());
    return mount(<TranslatePage />, text('Translate a document'));
  });
  state('translate', 'ready', 'A file and both languages are chosen.', async () => {
    server.use(signedIn());
    const view = renderWithClient(<TranslatePage />);
    await fillTranslate();
    return view;
  });
  state('translate', 'incomplete', 'Translate was pressed with fields missing: a warning and a message under each empty field.', async () => {
    server.use(signedIn());
    const view = await mount(<TranslatePage />, text('Translate a document'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Translate' }));
    await screen.findByText('Choose the language to translate into.');
    return view;
  });
  state('translate', 'incomplete-languages', 'Translate was pressed with a file and no languages: the warning asks to fix the fields marked below.', async () => {
    server.use(signedIn());
    const view = renderWithClient(<TranslatePage />);
    await screen.findByText('Translate a document');
    const user = userEvent.setup();
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, new File(['#'.repeat(4300)], 'лекція-про-мости.md', { type: 'text/markdown' }));
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await screen.findByText('Fix the fields marked below.');
    return view;
  });
  state('translate', 'uploading', 'The request is in flight: every field is locked and the button is busy.', async () => {
    server.use(signedIn());
    // A multipart request MSW holds open is written to the network by undici, so the request in flight is held
    // here instead: the upload never settles and never leaves the process.
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      init?.method === 'POST' && String(input).includes('/jobs?') ? new Promise<Response>(() => undefined) : realFetch(input, init),
    );
    const view = renderWithClient(<TranslatePage />);
    const user = await fillTranslate();
    await user.click(screen.getByRole('button', { name: 'Translate' }));
    await screen.findByRole('button', { name: 'Translate', busy: true });
    return view;
  });
  for (const [id, code, status, data, file, type] of [
    ['pdf-corrupt', 'pdf_corrupt', 422, 'The upload was refused: the PDF is damaged.', 'звіт.pdf', 'application/pdf'],
    ['storage-full', 'storage_full', 507, 'The upload was refused: the service has no space to store the file.', undefined, undefined],
    ['file-too-large', 'file_too_large', 413, 'The upload was refused: the file is larger than the service accepts. This is where a limit appears, inside its message.', undefined, undefined],
    ['plan-pages-limit', 'pdf_pages_limit', 422, 'The upload was refused: the PDF has more pages than the plan allows.', 'архів.pdf', 'application/pdf'],
    ['at-once-limit', 'translations_at_once_limit', 429, 'The upload was refused: as many translations in progress as the plan allows.', undefined, undefined],
  ] as const) {
    state('translate', id, data, () => translateRefused(() => problem(code, status), alertText(code), file, type));
  }
  state('translate', 'rate-limited', 'Too many requests: the message and the wait the service asked for.', () =>
    translateRefused(() => problem('rate_limited', 429, { headers: { 'retry-after': '30' } }), text('Wait 30 seconds before the next try.')),
  );
  state('translate', 'upload-too-large', 'The web server refused the body before the API did: read by its status as upload_too_large.', () =>
    translateRefused(() => new HttpResponse(null, { status: 413 }), alertText('upload_too_large')),
  );
  state('translate', 'unreadable-response', 'The service answered with something that is not JSON.', () =>
    translateRefused(() => new HttpResponse('not json', { status: 200 }), text('The service answered with something that is not valid JSON.')),
  );
  state('translate', 'unknown-status', 'An answer with no code of its own, read by its status.', () =>
    translateRefused(() => new HttpResponse('teapot', { status: 418 }), text('The service answered with status 418')),
  );
  state('translate', 'unknown-code-no-text', 'A refusal with a code the catalogue does not know and no text of its own: the status and the generic next step.', () =>
    translateRefused(() => HttpResponse.json({ code: 'weird_code' }, { status: 400 }), text('which is not one of its own errors.')),
  );
  state('translate', 'session-expired', 'The session ended while the form was open: the refusal and a link to sign in again.', () =>
    translateRefused(() => problem('unauthenticated', 401), text('Sign in again')),
  );
  state('translate', 'recent-jobs', 'The list of translations this browser started, shown under the form with the state of each.', async () => {
    const at = Date.now();
    const rows = [
      ['j1', 'лекція-про-мости.md', 'uk', 'en', job({ state: 'running', percent: 40, units: { done: 20, dead: 0, total: 50 } })],
      ['j2', 'звіт.pdf', 'uk', 'de', finished()],
      ['j3', 'нотатки.md', 'uk', 'pl', finished({ low_confidence_count: 2 })],
      ['j4', 'доповідь.md', 'uk', 'en', job({ state: 'failed', error_code: 'unit_dead' })],
      ['j5', 'чернетка.md', 'uk', 'fr', job({ state: 'cancelled' })],
    ] as const;
    remembered.jobs = rows.map(([id, fileName, sourceLanguage, targetLanguage]) => ({ id, accountId: 'a1', fileName, sourceLanguage, targetLanguage, createdAt: at }));
    server.use(
      signedIn(),
      ...rows.map(([id, , , , fixture]) => http.get(`${API}/jobs/${id}`, () => HttpResponse.json(jobStatus({ ...fixture, id })))),
    );
    return mount(<TranslatePage />, async () => {
      await screen.findByText('чернетка.md');
      await screen.findByText(/uk to fr, Cancelled/);
    });
  });
  state('translate', 'sign-out-failed', 'Signing out failed for a reason that is not the session: the button says so and the person stays signed in.', async () => {
    server.use(signedIn(), http.delete(`${API}/auth/session`, () => HttpResponse.json({ code: 'internal_error', message: 'x' }, { status: 500 })));
    const view = await mount(<TranslatePage />, text('Translate a document'));
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign out' }));
    await screen.findByRole('button', { name: 'Sign out failed, try again' });
    return view;
  });
});

// ------------------------------------------------------------------------------------------------ job

describe('job', () => {
  state('job', 'loading', 'No answer yet.', () => jobScreen(['wait'], text('Loading the translation...')));
  for (const [id, label, fixture, data] of [
    ['received', 'Received', job({ state: 'received' }), 'The service has the job and has not started on it.'],
    ['checking', 'Checking the file', job({ state: 'checking' }), 'The file is being checked.'],
    ['queued', 'Waiting for a free worker', job({ state: 'queued' }), 'Waiting for a free worker.'],
    ['running-percent', 'Translating', job({ state: 'running', percent: 42, units: { done: 21, dead: 0, total: 50 } }), 'Translating, with the percent and the parts done.'],
    ['running-unknown-total', 'Translating', job({ state: 'running', percent: null, units: { done: 12, dead: 0, total: 12 } }), 'Translating while the total is not final: no percent, the parts done are counted without "of".'],
  ] as const) {
    state('job', id, data, () => jobScreen([fixture], text(label)));
  }
  state('job', 'running-slow', 'After 45 seconds on screen the page says the job keeps running on the server.', () => {
    script(job({ state: 'running', percent: 42, units: { done: 21, dead: 0, total: 50 } }));
    // JobPage fixes the time at 45 seconds; the same three components with the time set to zero.
    return mount(
      <AppFrame>
        <RequireSession>
          <JobStatusView id={ID} slowAfterMs={0} />
        </RequireSession>
      </AppFrame>,
      text('This is taking longer than usual.'),
    );
  });
  state('job', 'reconnecting', 'The connection to the service was lost while the job runs: a warning above the last status; the page tries again by itself.', async () => {
    script(job({ state: 'running', percent: 42, units: { done: 21, dead: 0, total: 50 } }), 'offline');
    const view = renderWithClient(<JobPage id={ID} />);
    await screen.findByText('Connection to the service lost', { exact: false }, { timeout: 5000 });
    return view;
  });
  state('job', 'service-trouble', 'The service answered with an error before any status: its message and next step, and the page tries again by itself.', () =>
    jobScreen([problem('intake_unavailable', 503)], text('This page tries again by itself.')),
  );
  state('job', 'succeeded', 'Finished: the download and the table of the language and the improved count.', () =>
    jobScreen([finished({ improved_blocks: 3 })], text('Your translation is ready')),
  );
  state('job', 'succeeded-detected', 'Finished; the source language was detected, not chosen.', () =>
    jobScreen([finished({ source_language_origin: 'detected' })], text('detected automatically')),
  );
  state('job', 'succeeded-origin-unknown', 'Finished; the service did not say where the language came from.', () =>
    jobScreen([finished({ source_language_origin: null })], text('origin not reported')),
  );
  state('job', 'succeeded-language-unknown', 'Finished; the service did not report the language.', () =>
    jobScreen([finished({ source_language: null })], text('Not reported')),
  );
  state('job', 'succeeded-kept', 'Finished, but some parts stayed in the source language: a warning, the parts quoted from the document (long ones cut and marked), and how many more are not listed.', () =>
    jobScreen([finished({ improved_blocks: 3, low_confidence_count: 5, kept_strings: { items: KEPT, omitted: 4 } })], text('not listed here.')),
  );
  state('job', 'succeeded-low-confidence', 'Finished with a high share of parts left in the source language: the stronger low-confidence warning.', () =>
    jobScreen([finished({ low_confidence: true, low_confidence_count: 12, kept_strings: { items: KEPT.slice(0, 2), omitted: 10 } })], text('The translation has low confidence')),
  );
  state('job', 'succeeded-low-confidence-only', 'Finished and flagged as low confidence with no part counted as kept.', () =>
    jobScreen([finished({ low_confidence: true, low_confidence_count: 0 })], text('Some parts of the text may be translated less accurately.')),
  );
  state('job', 'nothing-translated', 'Every part stayed in the source language: the page does not present the file as a translation.', () =>
    jobScreen([finished({ low_confidence_count: 50, kept_strings: { items: KEPT.slice(0, 3), omitted: 47 } })], text('You can still download that file')),
  );
  state('job', 'download-loading', 'The download was pressed and the file is on its way: the button is busy.', async () => {
    server.use(http.get(`${API}/jobs/${ID}/output`, never));
    const view = await jobScreen([finished()], text('Your translation is ready'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Download translated file' }));
    await screen.findByRole('button', { name: 'Download translated file', busy: true });
    return view;
  });
  state('job', 'download-failed', 'The download was refused: the failure is shown above the button.', async () => {
    server.use(http.get(`${API}/jobs/${ID}/output`, () => problem('output_not_ready', 409)));
    const view = await jobScreen([finished()], text('Your translation is ready'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Download translated file' }));
    await alertText('output_not_ready')();
    return view;
  });
  state('job', 'failed', 'The job failed with a code: the catalogue message and next step, the code, how many parts failed, and a link to start again.', () =>
    jobScreen([job({ state: 'failed', error_code: 'unit_dead', units: { done: 47, dead: 3, total: 50 } })], text('3 of 50 parts could not be translated.')),
  );
  state('job', 'failed-pdf-scanned', 'A PDF job failed because the file is a scan.', () =>
    jobScreen([job({ state: 'failed', error_code: 'pdf_scanned' })], alertText('pdf_scanned')),
  );
  state('job', 'failed-unknown-code', 'The job failed with a code the catalogue does not know: the generic message names the code.', () =>
    jobScreen([job({ state: 'failed', error_code: 'weird_failure' })], text('The service reported the error weird_failure.')),
  );
  state('job', 'failed-no-reason', 'The job failed and the service gave no code.', () =>
    jobScreen([job({ state: 'failed', error_code: null })], text('The translation stopped and the service gave no reason.')),
  );
  state('job', 'cancelled', 'The job was cancelled.', () => jobScreen([job({ state: 'cancelled' })], text('This translation was cancelled')));
  state('job', 'not-found', 'The job is not on this account (or is gone): the refusal and a link to start a new translation.', () =>
    jobScreen([problem('job_not_found', 404)], alertText('job_not_found')),
  );
  state('job', 'session-expired', 'The session ended while the job was open: the refusal and a Sign in link that returns to this job.', () => {
    server.use(signedIn(), http.get(`${API}/jobs/${ID}`, () => problem('unauthenticated', 401)));
    return mount(<JobPage id={ID} />, alertText('unauthenticated'));
  });
});

// ------------------------------------------------------------------------------------------------ one state for each code a screen can show

// screens.config.json says which catalogue domains (the fragment files) a screen can show; each code of those domains
// gets its own state on that screen, so a code added to a domain gets a state without anyone writing one. The states
// written by hand above cover some of the codes; those are skipped here.
const domains = JSON.parse(fs.readFileSync(path.join(ROOT, `${PROTO}/screens.config.json`), 'utf8')).code_screens as Record<string, string[]>;
const codesOf = (screenId: string) =>
  Object.entries(catalogue())
    .filter(([, entry]) => domains[screenId]?.includes(path.basename(entry.source).replace('.messages.json', '')))
    .map(([code]) => code)
    .sort();
const BY_HAND: Record<string, string[]> = {
  translate: ['pdf_corrupt', 'storage_full', 'file_too_large', 'pdf_pages_limit', 'translations_at_once_limit'],
  job: ['unit_dead', 'pdf_scanned', 'job_not_found', 'output_not_ready'],
  'sign-in': ['invalid_credentials', 'account_blocked', 'rate_limited'],
};

describe('a state for each code of the domains a screen can show', () => {
  for (const code of codesOf('translate').filter((c) => !BY_HAND.translate.includes(c))) {
    state('translate', `refused-${code}`, `The upload was refused with ${code}.`, () => translateRefused(() => problem(code, 422), alertText(code)));
  }
  for (const code of codesOf('job').filter((c) => !BY_HAND.job.includes(c))) {
    state('job', `failed-${code}`, `The job failed with ${code}.`, () => jobScreen([job({ state: 'failed', error_code: code })], alertText(code)));
  }
  for (const code of codesOf('sign-in').filter((c) => !BY_HAND['sign-in'].includes(c))) {
    state('sign-in', `refused-${code}`, `Signing in was refused with ${code}.`, async () => {
      server.use(http.post(`${API}/auth/session`, () => authProblem(code, 400)));
      const view = await mount(<SignInPage />, () => screen.findByLabelText('Email'));
      await creds('Sign in');
      await alertText(code)();
      return view;
    });
  }
});

// ------------------------------------------------------------------------------------------------ failure alert, errors, boundaries

const lost = new ApiError({ kind: 'connection', status: 0, code: 'connection_lost', message: 'The connection to the service was lost.', nextStep: 'Check your network connection.' });

describe('the failure alert on its own', () => {
  for (const [id, data, error] of [
    ['unexpected', 'Something that is not an answer of the service stopped a step: the reason and a reload.', new Error('Failed to fetch')],
    ['thrown-without-message', 'Something that is not an Error stopped a step: the generic sentence.', 'boom'],
    ['wait-and-detail', 'A refusal that names a wait and a detail.', new ApiError({ kind: 'problem', status: 429, code: 'rate_limited', message: errorText('rate_limited')?.message ?? '', nextStep: errorText('rate_limited')?.next_step ?? '', retryAfterSeconds: 30, detail: 'Ten attempts in one minute.' })],
    ['connection', 'A request that got no answer: a warning.', lost],
  ] as const) {
    state('failure-alert', id, data, () => mount(<GuestFrame><FailureAlert error={error} /></GuestFrame>, () => Promise.resolve()));
  }
});

function catalogue(): Record<string, { message: string; next_step: string; source: string }> {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/design/messages.json'), 'utf8')).codes;
}

describe('every code of the generated catalogue', () => {
  state('errors', 'all-codes', 'Each code of docs/design/messages.json as a failure alert, built the way the application builds it from a refusal: the catalogue message, the next step and the code.', () => {
    const codes = Object.keys(catalogue()).sort();
    return mount(
      <GuestFrame>
        <div className="flex flex-col gap-4">
          {codes.map((code) => {
            const known = errorText(code);
            if (known === undefined) throw new Error(`${code} is in docs/design/messages.json and the application has no text for it`);
            expect(known.message, `${code}: the application and the generated catalogue disagree`).toBe(catalogue()[code]?.message);
            return (
              <div key={code} data-error-code={code}>
                <FailureAlert error={new ApiError({ kind: 'problem', status: 400, code, message: known.message, nextStep: known.next_step })} />
              </div>
            );
          })}
        </div>
      </GuestFrame>,
      () => Promise.resolve(),
    );
  });
});

describe('error boundaries', () => {
  it('route-error/default', () => {
    recordStatic('route-error', 'default', 'A render or data error inside a page: the message of the error and a retry; the page chrome stays.', renderToStaticMarkup(<RouteError error={new Error('Cannot read the translation.')} reset={() => undefined} />));
  });
  it('global-error/default', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error('Unexpected token.')} reset={() => undefined} />);
    const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html;
    recordStatic('global-error', 'default', 'An error in the root layout: the message of the error and a retry, shown instead of the whole document.', body);
  });
});

// ------------------------------------------------------------------------------------------------ the manifest and the stylesheet

describe('the manifest and the stylesheet', () => {
  it('records the states and the stylesheet that the pages use', async () => {
    const base = path.join(ROOT, 'apps/web/app/globals.css');
    const result = await postcss([tailwind()]).process(fs.readFileSync(base, 'utf8'), { from: base });
    const css = result.css.replace(/url\((['"]?)\.\.\/fonts\//g, 'url($1../../../packages/ui/fonts/').replace(/[ \t]+$/gm, '');
    emit(`${PROTO}/app.css`, css);
    const manifest = { _note: 'Written by apps/web/src/test/prototype/pages.test.tsx. Do not edit by hand.', source_hash: productHash(ROOT), css_sha: sha(css), states: recorded };
    emit(`${PROTO}/states.json`, `${JSON.stringify(manifest, null, 2)}\n`);
    expect(recorded.length).toBeGreaterThan(40);
  });
});
