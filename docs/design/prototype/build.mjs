// Writes the static prototype pages, docs/design/screens.json and the inventory table of docs/design/README.md.
// The definition of every screen and state is here, once; check.mjs reads the written files and compares them with
// apps/web (the built screens), so a screen or a message that leaves one side makes the check fail.
//
// Run from the repository root: node docs/design/prototype/build.mjs [--root <dir>] [--check]
//   --check  writes nothing and exits 1 when a written file differs from what this script would write.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TICKET = 'DT-004';
const BUILDER = 'DT-041';

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------------------------------------------------------
// Parts. Each one mirrors a component of packages/ui as the web application uses it.
// ---------------------------------------------------------------------------------------------------------------

function alert(severity, code, title, body = '') {
  const role = severity === 'error' || severity === 'warning' ? 'alert' : 'status';
  return (
    `<div class="alert alert-${severity}" role="${role}" data-alert data-severity="${severity}"` +
    `${code ? ` data-code="${esc(code)}"` : ''}>` +
    `<div class="alert-title">${esc(title)}</div>` +
    `${body ? `<div class="alert-body">${esc(body)}</div>` : ''}` +
    `${code ? `<code class="alert-code">${esc(code)}</code>` : ''}</div>`
  );
}
const text = (body, variant = 'body') => `<p class="text-${variant}">${esc(body)}</p>`;
const title = (body) => `<h1 class="text-title">${esc(body)}</h1>`;
const link = (href, label, variant = 'link', attrs = '') => `<a class="link link-${variant}" href="${href}"${attrs}>${esc(label)}</a>`;
const button = (label, { variant = 'primary', loading = false, disabled = false, type = 'button' } = {}) =>
  `<button class="button button-${variant}" type="${type}"${loading ? ' aria-busy="true" disabled' : disabled ? ' disabled' : ''}>` +
  `${loading ? '<span class="spinner" aria-hidden="true"></span>' : ''}${esc(label)}</button>`;
const stack = (...parts) => `<div class="stack">${parts.join('')}</div>`;
const stackLarge = (...parts) => `<div class="stack stack-large">${parts.join('')}</div>`;
const panel = (heading, ...parts) => `<section class="panel"><h2 class="panel-title">${esc(heading)}</h2>${parts.join('')}</section>`;
const progress = (label, value) =>
  `<div class="progress" data-progress="${value === null ? 'unknown' : value}"><div class="progress-head"><span>${esc(label)}</span>` +
  `${value === null ? '' : `<span class="muted">${value}%</span>`}</div><div class="progress-track">` +
  `<div class="progress-fill${value === null ? ' progress-unknown' : ''}"${value === null ? '' : ` style="width: ${value}%"`}></div></div></div>`;
function field(label, name, kind, { value = '', error = '', options = [], disabled = false } = {}) {
  const id = `f-${name}`;
  const control =
    kind === 'select'
      ? `<select id="${id}" name="${name}"${disabled ? ' disabled' : ''}${error ? ' class="invalid"' : ''}>` +
        options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('') +
        '</select>'
      : `<input id="${id}" name="${name}" type="${kind}" value="${esc(value)}"${error ? ' class="invalid"' : ''}>`;
  return `<div class="field"><label for="${id}">${esc(label)}</label>${control}${error ? `<p class="field-error">${esc(error)}</p>` : ''}</div>`;
}
const table = (caption, rows) =>
  `<table><caption>${esc(caption)}</caption><thead><tr><th>Item</th><th>Value</th></tr></thead><tbody>` +
  rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('') +
  '</tbody></table>';

const LANGS = [
  ['en', 'English'], ['uk', 'Ukrainian'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'],
  ['it', 'Italian'], ['pl', 'Polish'], ['pt', 'Portuguese'], ['cs', 'Czech'], ['nl', 'Dutch'],
];
const LANG_OPTIONS = [['', 'Choose a language'], ...LANGS];
const FORMATS_HINT = 'Markdown or PDF, dropped here or chosen from your files';

function dropArea(file) {
  return (
    `<label class="drop" data-drop><span class="drop-label">Choose a document</span><span class="drop-hint">${esc(FORMATS_HINT)}</span>` +
    `${file ? `<span class="drop-file"><span>${esc(file.name)}</span><span class="muted">${esc(file.size)}</span></span>` : ''}</label>`
  );
}

function translateForm({ file, source = '', target = '', problems = {}, error = '', locked = false, loading = false, again = false }) {
  const alerts = Object.keys(problems).length
    ? alert('warning', 'form_incomplete', 'The form is not complete', problems.file ?? 'Fix the fields marked below.')
    : '';
  return (
    '<form class="form" aria-label="New translation" data-form="new-translation">' +
    dropArea(file) +
    alerts +
    '<div class="row" data-row="languages">' +
    field('Source language', 'sourceLanguage', 'select', { value: source, options: LANG_OPTIONS, error: problems.source, disabled: locked }) +
    field('Target language', 'targetLanguage', 'select', { value: target, options: LANG_OPTIONS, error: problems.target, disabled: locked }) +
    '</div>' +
    error +
    (again ? link('sign-in--default.html', 'Sign in again') : '') +
    button('Translate', { type: 'submit', loading, disabled: locked && !loading }) +
    '</form>'
  );
}

const INTRO =
  'Choose a file, the language it is written in and the language you want. The job keeps its own page, so you can close this one and come back to it.';

function translateBody(parts) {
  return stackLarge(title('Translate a document'), text(INTRO, 'muted'), ...parts);
}

function recent(rows) {
  return panel(
    'Your recent translations',
    stack(
      '<ul class="list">' +
        rows
          .map(([name, pair, state]) => `<li data-recent>${link('job--running-percent.html', name)}<span class="muted">${esc(pair)}, ${esc(state)}</span></li>`)
          .join('') +
        '</ul>',
    ),
  );
}

function credentials(mode, { problems = false, error = '', loading = false, email = '' } = {}) {
  const copy =
    mode === 'sign-in'
      ? { title: 'Sign in', submit: 'Sign in', other: 'No account yet? Register', href: 'register--default.html' }
      : { title: 'Create an account', submit: 'Register', other: 'Already have an account? Sign in', href: 'sign-in--default.html' };
  return stackLarge(
    title(copy.title),
    `<form class="form" aria-label="${esc(copy.title)}">` +
      field('Email', 'email', 'email', { value: email, error: problems ? 'Enter your email address.' : '' }) +
      field('Password', 'password', 'password', { error: problems ? 'Enter your password.' : '' }) +
      (problems ? alert('warning', 'form_incomplete', 'The form is not complete', 'Fix the fields marked below.') : '') +
      error +
      button(copy.submit, { type: 'submit', loading }) +
      '</form>',
    link(copy.href, copy.other),
  );
}

// The job page. A Panel titled "Your translation" with the job id, then the part of the state.
const JOB_ID = '7c1d2f4e-5a60-4b8e-9d3a-0f6b21c8e9a4';
function jobPage(...parts) {
  return panel('Your translation', text(`Job ${JOB_ID}`, 'mono'), ...parts);
}
const running = (label, value, note, slow = false) =>
  stack(
    progress(label, value),
    text(note, 'muted'),
    slow
      ? text(
          'This is taking longer than usual. Your translation keeps running on the server: you can close this page and open it again from your recent translations.',
          'muted',
        )
      : '',
  );

const KEPT_UK = [
  'Не забудьте перевірити посилання на джерела в кінці розділу.',
  'Подяка: вдячні всім, хто допоміг із записом лекції у Львові.',
  'Запис «Київ, 2025» залишено без змін, бо це назва видання.',
];
function keptList(items, more = 0) {
  return (
    '<section aria-labelledby="kept-h" data-kept>' +
    stack(
      text('Parts of the text that stayed in the source language:').replace('<p ', '<p id="kept-h" '),
      `<ul class="bullets">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`,
      more > 0 ? text(`And ${more} more ${more === 1 ? 'part' : 'parts'} not listed here.`, 'muted') : '',
    ) +
    '</section>'
  );
}

const sourceRow = (value) => ['Source language', value];
const improvedRow = (n) => ['Parts of the text improved by the model', String(n)];

function succeeded({ kind = 'plain', kept = 0, improved = 0, language = 'English (chosen by you)', downloadError = '' }) {
  const parts = [];
  if (kind === 'nothing') {
    parts.push(
      alert(
        'warning',
        undefined,
        'Nothing was translated',
        'Nothing was translated: every part of the text stayed in the source language, so the file is the original text. You can still download that file, but it is not a translation.',
      ),
    );
  } else {
    parts.push(
      alert(
        'success',
        undefined,
        'Your translation is ready',
        kept === 0
          ? 'Download the translated file below.'
          : 'Download the translated file below. It is not complete: some parts of the text stayed in the source language, as the warning says.',
      ),
    );
    const notice = `${kept} ${kept === 1 ? 'part of the text' : 'parts of the text'} could not be translated and ${kept === 1 ? 'stays' : 'stay'} in the source language in the translated file.`;
    if (kind === 'low-confidence') {
      parts.push(alert('warning', undefined, 'The translation has low confidence', `${notice} Read the result before you rely on it.`));
    } else if (kept > 0) {
      parts.push(alert('warning', undefined, 'Part of the document was not translated', `${notice} Read the result before you rely on it.`));
    }
  }
  if (kept > 0) parts.push(keptList(KEPT_UK.slice(0, 3), kind === 'nothing' ? 0 : 2));
  if (downloadError) parts.push(downloadError);
  parts.push(
    stack(
      button(kind === 'nothing' ? 'Download the original text as a file' : 'Download translated file', {
        variant: kind === 'nothing' ? 'secondary' : 'primary',
      }),
    ).replace('class="stack"', 'class="stack stack-start"'),
  );
  parts.push(table('About this translation', [sourceRow(language), improvedRow(improved)]));
  return jobPage(stackLarge(...parts));
}

const failedBlock = (code, message, nextStep, dead) =>
  jobPage(
    stack(
      alert('error', code, message, nextStep),
      dead ? text(dead, 'muted') : '',
      stack(link('translate--empty.html', 'Start a new translation', 'button')),
    ),
  );

// ---------------------------------------------------------------------------------------------------------------
// The screens and states. `anchors` are literal strings the page shows and the screen's source files contain.
// ---------------------------------------------------------------------------------------------------------------

export function definitions(table_) {
  const m = (code) => {
    const entry = table_.codes[code];
    if (!entry) throw new Error(`the committed copy of the message table has no code "${code}"`);
    return entry;
  };
  const failure = (code, severity = 'error') => alert(severity, code, m(code).message, m(code).next_step);

  const CRED = 'apps/web/src/layers/features/auth/ui/CredentialsForm.tsx';
  const TRANSLATE = [
    'apps/web/src/layers/views/translate/ui/TranslatePage.tsx',
    'apps/web/src/layers/features/translate/ui/TranslateForm.tsx',
    'apps/web/src/layers/features/translate/ui/RecentJobs.tsx',
    'apps/web/src/layers/features/translate/model/options.ts',
    'apps/web/src/layers/features/auth/ui/RequireSession.tsx',
    'apps/web/src/layers/shared/ui/FailureAlert.tsx',
    'apps/web/src/layers/shared/api/translator.ts',
  ];
  const JOB = [
    'apps/web/src/layers/features/job/ui/JobStatusView.tsx',
    'apps/web/src/layers/shared/api/translator.ts',
    'apps/web/src/layers/shared/ui/FailureAlert.tsx',
  ];
  const file = { name: 'лекція-про-мости.md', size: '42 KB' };

  const screens = [
    {
      id: 'sign-in',
      title: 'Sign in',
      route: '/en/sign-in',
      source: [CRED, 'apps/web/src/layers/views/sign-in/ui/SignInPage.tsx', 'apps/web/src/layers/shared/api/translator.ts'],
      frame: 'guest',
      data: 'Email and password. Nothing about the account is shown before the user is signed in.',
      states: [
        { id: 'default', data: 'Empty form with a link to Register.', body: credentials('sign-in'), anchors: ['Sign in', 'No account yet? Register', 'Email', 'Password'] },
        { id: 'incomplete', data: 'The form was sent with a field empty: a warning and a message under each field.', body: credentials('sign-in', { problems: true }), anchors: ['Enter your email address.', 'Enter your password.', 'The form is not complete'], codes: ['form_incomplete'] },
        { id: 'signing-in', data: 'The request is in flight: the button is busy.', body: credentials('sign-in', { loading: true, email: 'olena@example.com' }), anchors: ['Sign in'] },
        { id: 'refused', data: 'The service refused the email and password, with the catalogue message and next step.', body: credentials('sign-in', { email: 'olena@example.com', error: failure('invalid_credentials') }), anchors: [], codes: ['invalid_credentials'] },
        { id: 'rate-limited', data: 'Too many attempts: the message, the next step and the wait.', body: credentials('sign-in', { email: 'olena@example.com', error: failure('rate_limited') }), anchors: [], codes: ['rate_limited'] },
        { id: 'connection-lost', data: 'The request got no answer: a warning, not an error.', body: credentials('sign-in', { email: 'olena@example.com', error: alert('warning', 'connection_lost', 'The connection to the service was lost.', 'Check your network connection. This page keeps trying and carries on by itself when the service answers again.') }), anchors: ['The connection to the service was lost.'], codes: ['connection_lost'] },
      ],
    },
    {
      id: 'register',
      title: 'Create an account',
      route: '/en/register',
      source: [CRED, 'apps/web/src/layers/views/register/ui/RegisterPage.tsx', 'apps/web/src/layers/shared/api/translator.ts'],
      frame: 'guest',
      data: 'Email and password.',
      states: [
        { id: 'default', data: 'Empty form with a link to Sign in.', body: credentials('register'), anchors: ['Create an account', 'Register', 'Already have an account? Sign in'] },
        { id: 'incomplete', data: 'A field left empty.', body: credentials('register', { problems: true }), anchors: ['Enter your email address.'], codes: ['form_incomplete'] },
        { id: 'registering', data: 'The request is in flight.', body: credentials('register', { loading: true, email: 'olena@example.com' }), anchors: ['Register'] },
        { id: 'email-taken', data: 'The email is already registered.', body: credentials('register', { email: 'olena@example.com', error: failure('email_taken') }), anchors: [], codes: ['email_taken'] },
      ],
    },
    {
      id: 'translate',
      title: 'Translate a document',
      route: '/en',
      source: TRANSLATE,
      frame: 'app',
      data: 'A file, the source language and the target language, the list of this browser\'s recent translations. No limit value and no upgrade button: neither is built.',
      states: [
        { id: 'checking-session', data: 'The session is being checked; nothing else is shown.', body: text('Checking your session...', 'muted'), anchors: ['Checking your session...'] },
        { id: 'session-unreachable', data: 'The session check failed: the failure and a Try again button.', body: stack(failure('internal_error'), button('Try again', { variant: 'secondary' })), anchors: ['Try again'], codes: ['internal_error'] },
        { id: 'empty', data: 'The form with nothing chosen. The source language field is on the left, the target language on the right.', body: translateBody([translateForm({})]), anchors: ['Translate a document', 'Choose a document', 'Source language', 'Target language', 'Translate', 'Choose a language', 'dropped here or chosen from your files'] },
        { id: 'ready', data: 'A file and both languages are chosen.', body: translateBody([translateForm({ file, source: 'uk', target: 'en' })]), anchors: ['Translate'], content: true },
        { id: 'incomplete', data: 'Translate was pressed with fields missing: a warning and a message under each empty field.', body: translateBody([translateForm({ problems: { file: 'Choose a document to translate.', source: 'Choose the language the document is written in.', target: 'Choose the language to translate into.' } })]), anchors: ['Choose a document to translate.', 'Choose the language the document is written in.', 'Choose the language to translate into.', 'The form is not complete'], codes: ['form_incomplete'] },
        { id: 'uploading', data: 'The request is in flight: every field is locked and the button is busy.', body: translateBody([translateForm({ file, source: 'uk', target: 'en', locked: true, loading: true })]), anchors: ['Translate'], content: true },
        { id: 'pdf-corrupt', data: 'The upload was refused: the PDF is damaged.', body: translateBody([translateForm({ file: { name: 'звіт.pdf', size: '1.2 MB' }, source: 'uk', target: 'en', error: failure('pdf_corrupt') })]), anchors: [], codes: ['pdf_corrupt'], content: true },
        { id: 'storage-full', data: 'The upload was refused: the service has no space to store the file.', body: translateBody([translateForm({ file, source: 'uk', target: 'en', error: failure('storage_full') })]), anchors: [], codes: ['storage_full'], content: true },
        { id: 'file-too-large', data: 'The upload was refused: the file is larger than the service accepts. This is where a limit appears, inside its message.', body: translateBody([translateForm({ file: { name: 'архів.pdf', size: '31 MB' }, source: 'uk', target: 'en', error: failure('file_too_large') })]), anchors: [], codes: ['file_too_large'], content: true },
        { id: 'rate-limited', data: 'Too many requests: the message and the wait.', body: translateBody([translateForm({ file, source: 'uk', target: 'en', error: failure('rate_limited') })]), anchors: [], codes: ['rate_limited'], content: true },
        { id: 'unexpected-error', data: 'A step failed with something that is not an answer of the service: a generic alert with the reason and a reload.', body: translateBody([translateForm({ file, source: 'uk', target: 'en', error: alert('error', 'unexpected_error', 'The page could not finish this step', 'Failed to fetch. Reload the page and try again.') })]), anchors: ['The page could not finish this step', 'Reload the page and try again.'], codes: ['unexpected_error'], content: true },
        { id: 'session-expired', data: 'The session ended while the form was open: the refusal and a link to sign in again.', body: translateBody([translateForm({ file, source: 'uk', target: 'en', error: failure('unauthenticated'), again: true })]), anchors: ['Sign in again'], codes: ['unauthenticated'], content: true },
        { id: 'recent-jobs', data: 'The list of translations this browser started, shown under the form.', body: translateBody([translateForm({}), recent([['лекція-про-мости.md', 'uk to en', 'Translating'], ['звіт.pdf', 'uk to de', 'Translation ready'], ['доповідь.md', 'uk to en', 'Translation failed'], ['нотатки.md', 'uk to pl', 'Cancelled']])]), anchors: ['Your recent translations'], content: true },
      ],
    },
    {
      id: 'job',
      title: 'Your translation',
      route: '/en/jobs/{id}',
      source: JOB,
      frame: 'app',
      data: 'The job id, the state in words, the progress, and for a finished job the download, the language used and the number of parts the model improved.',
      states: [
        { id: 'loading', data: 'No answer yet.', body: jobPage(text('Loading the translation...', 'muted')), anchors: ['Loading the translation...', 'Your translation'] },
        { id: 'received', data: 'The service has the job and has not started on it: the state is called Received.', body: jobPage(running('Received', null, 'The service is working on the document.')), anchors: ['The service is working on the document.'] },
        { id: 'checking', data: 'The file is being checked: the state is called Checking the file.', body: jobPage(running('Checking the file', null, 'The service is working on the document.')), anchors: ['Checking the file', 'The service is working on the document.'] },
        { id: 'queued', data: 'Waiting for a free worker.', body: jobPage(running('Waiting for a free worker', null, 'The service is working on the document.')), anchors: ['Waiting for a free worker'] },
        { id: 'running-percent', data: 'Translating, with the percent and the parts done.', body: jobPage(running('Translating', 42, '21 of 50 parts translated.')), anchors: ['Translating', 'parts translated.'] },
        { id: 'running-unknown-total', data: 'Translating while the total is not final: no percent, the parts done are counted without "of".', body: jobPage(running('Translating', null, '12 parts translated so far.')), anchors: ['translated so far.'] },
        { id: 'running-slow', data: 'After 45 seconds on screen the page says the job keeps running on the server.', body: jobPage(running('Translating', 42, '21 of 50 parts translated.', true)), anchors: ['This is taking longer than usual.', 'you can close this page and open it again from your recent translations.'] },
        { id: 'reconnecting', data: 'The connection to the service was lost while the job runs: a warning; the page tries again by itself.', body: jobPage(alert('warning', 'connection_lost', 'Connection to the service lost', 'Your translation keeps running on the server. This page tries again by itself and carries on when the service answers.'), running('Translating', 42, '21 of 50 parts translated.')), anchors: ['Connection to the service lost', 'Your translation keeps running on the server. This page tries again by itself and carries on when the service answers.'], codes: ['connection_lost'] },
        { id: 'service-trouble', data: 'The service answered with an error while the job runs: its message and next step, and the page tries again by itself.', body: jobPage(alert('warning', 'intake_unavailable', m('intake_unavailable').message, `${m('intake_unavailable').next_step} This page tries again by itself.`), text('Loading the translation...', 'muted')), anchors: ['This page tries again by itself.'], codes: ['intake_unavailable'] },
        { id: 'succeeded', data: 'Finished with nothing left in the source language: the download and the table of the language and the improved count.', body: succeeded({ improved: 3 }), anchors: ['Your translation is ready', 'Download the translated file below.', 'Download translated file', 'About this translation', 'Source language', 'Parts of the text improved by the model'] },
        { id: 'succeeded-detected', data: 'Finished; the source language was detected, not chosen.', body: succeeded({ improved: 0, language: 'Ukrainian (detected automatically)' }), anchors: ['detected automatically'] },
        { id: 'succeeded-kept', data: 'Finished, but some parts stayed in the source language: a warning, the parts quoted from the document, and how many more are not listed.', body: succeeded({ kind: 'kept', kept: 5, improved: 3, language: 'Ukrainian (chosen by you)' }), anchors: ['Part of the document was not translated', 'Parts of the text that stayed in the source language:', 'not listed here.', 'could not be translated and'], content: true },
        { id: 'succeeded-low-confidence', data: 'Finished with a high share of parts left in the source language: the stronger low-confidence warning.', body: succeeded({ kind: 'low-confidence', kept: 12, improved: 1, language: 'Ukrainian (chosen by you)' }), anchors: ['The translation has low confidence', 'Read the result before you rely on it.'], content: true },
        { id: 'nothing-translated', data: 'Every part stayed in the source language: the page does not present the file as a translation.', body: succeeded({ kind: 'nothing', kept: 3, language: 'Ukrainian (chosen by you)' }), anchors: ['Nothing was translated', 'Download the original text as a file', 'You can still download that file, but it is not a translation.'], content: true },
        { id: 'download-failed', data: 'The download was refused: the failure is shown above the button.', body: succeeded({ improved: 3, downloadError: failure('job_failed') }), anchors: ['Download translated file'], codes: ['job_failed'] },
        { id: 'failed', data: 'The job failed with a code: the catalogue message and next step, the code, and a link to start again.', body: failedBlock('unit_dead', m('unit_dead').message, m('unit_dead').next_step, '3 of 50 parts could not be translated.'), anchors: ['Start a new translation', 'parts could not be translated.'], codes: ['unit_dead'] },
        { id: 'failed-pdf-scanned', data: 'A PDF job failed because the file is a scan.', body: failedBlock('pdf_scanned', m('pdf_scanned').message, m('pdf_scanned').next_step, ''), anchors: ['Start a new translation'], codes: ['pdf_scanned'] },
        { id: 'failed-no-reason', data: 'The job failed and the service gave no code.', body: failedBlock('no_reason_given', 'The translation stopped and the service gave no reason.', 'Try again in a few minutes. If it keeps happening, give the operator the code shown with this message.', ''), anchors: ['The translation stopped and the service gave no reason.'], codes: ['no_reason_given'] },
        { id: 'cancelled', data: 'The job was cancelled.', body: jobPage(alert('info', 'cancelled', 'This translation was cancelled', 'Start a new translation when you are ready.')), anchors: ['This translation was cancelled', 'Start a new translation when you are ready.'], codes: ['cancelled'] },
        { id: 'not-found', data: 'The job is not on this account (or is gone): the refusal and a link to start a new translation.', body: jobPage(stack(failure('job_not_found'), stack(link('translate--empty.html', 'Start a new translation', 'button')))), anchors: ['Start a new translation'], codes: ['job_not_found'] },
        { id: 'session-expired', data: 'The session ended: the refusal and a Sign in link that returns to this job.', body: jobPage(stack(failure('unauthenticated'), stack(link('sign-in--default.html', 'Sign in', 'button')))), anchors: ['Sign in'], codes: ['unauthenticated'] },
      ],
    },
    {
      id: 'route-error',
      title: 'This page could not be shown',
      route: 'error boundary of the locale segment',
      source: ['apps/web/app/[locale]/error.tsx'],
      frame: 'guest',
      data: 'A render or data error inside a page: the message of the error and a retry.',
      states: [
        { id: 'default', data: 'The page chrome stays around the fallback.', body: stack(alert('error', 'render_failed', 'This page could not be shown', 'Cannot read the translation. Try again, or go back to the start page.'), button('Try again', { variant: 'secondary' })), anchors: ['This page could not be shown', 'Try again, or go back to the start page.'], codes: ['render_failed'] },
      ],
    },
    {
      id: 'global-error',
      title: 'The application could not start',
      route: 'error boundary of the root layout',
      source: ['apps/web/app/global-error.tsx'],
      frame: 'guest',
      data: 'An error in the root layout: the message of the error and a retry.',
      states: [
        { id: 'default', data: 'Shown instead of the whole document.', body: stack(alert('error', 'render_failed', 'The application could not start', 'Unexpected token. Reload the page. If it keeps happening, tell the operator.'), button('Try again', { variant: 'secondary' })), anchors: ['The application could not start', 'Reload the page. If it keeps happening, tell the operator.'], codes: ['render_failed'] },
      ],
    },
  ];

  const not_built = [
    { id: 'youtube-link', what: 'A choice between a file and a YouTube link on the new translation screen.', ticket: 'DT-041', absent_in_product: ['YouTube'] },
    { id: 'optional-source-language', what: 'The source language as an optional field, detected when left empty. The form requires it, and the API answers source_language_required.', ticket: 'DT-041', absent_in_product: ['Detect the language'] },
    { id: 'improvement-stage', what: 'The improvement stage on the job screen with flagged blocks handled, and each improved block with the engine\'s translation, the improved translation and the reason. The job screen shows only the count of improved parts.', ticket: 'DT-041', absent_in_product: ['flagged'] },
    { id: 'upgrade-button', what: 'The upgrade button marked as not available yet, on the new translation screen and on Settings.', ticket: 'DT-079', absent_in_product: ['Upgrade'] },
    { id: 'settings', what: 'The Settings screen with the plan name and its four limits.', ticket: 'DT-079', absent_in_product: ['Settings'] },
    { id: 'admin-sign-in', what: 'The administrator application: sign-in with the states signed out, wrong password and role refused.', ticket: 'DT-087', absent_in_product: ['Administrator'] },
    { id: 'admin-overview', what: 'The administrator overview: service health, accounts summary, five menu entries that do not navigate.', ticket: 'DT-087', absent_in_product: ['Usage and cost'] },
    { id: 'suspended-account', what: 'A page for a suspended account. The API answers account_blocked and the web application shows it where the request failed, as a message.', ticket: 'DT-041', absent_in_product: ['suspended'] },
  ];

  const api_only = [
    { id: 'download', what: 'The translated file. The Download button of the job screen calls it and saves the file.', route: 'GET /jobs/{id}/output', built_by: 'api-only' },
  ];

  return { screens, not_built, api_only };
}

// ---------------------------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------------------------

const BRAND = 'Stark Future';
const AFFILIATION = 'Not affiliated with Stark Future';

export const pageName = (screen, state) => `${screen}--${state}.html`;

function frame(kind, body, signedIn) {
  const nav =
    kind === 'app' && signedIn
      ? `<nav>${link('translate--empty.html', 'New translation')}<button class="button button-secondary" type="button">Sign out</button></nav>`
      : '';
  return (
    `<header class="header"><span class="brand">${esc(BRAND)}</span>${nav}</header>` +
    `<main class="content">${body}</main><footer class="footer"><p class="muted">${esc(AFFILIATION)}</p></footer>`
  );
}

function page(screen, state, body) {
  const signedIn = !['checking-session', 'session-unreachable'].includes(state.id);
  return (
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    `<title>${esc(screen.title)} - ${esc(state.id)} - prototype</title>\n` +
    '<link rel="stylesheet" href="tokens.css">\n<link rel="stylesheet" href="prototype.css">\n</head>\n' +
    `<body data-screen="${screen.id}" data-state="${state.id}"${state.content ? ' data-shows-content' : ''}>\n` +
    `${frame(screen.frame, body, signedIn)}\n` +
    `<aside class="proto-bar"><a href="index.html">Prototype index</a> <span class="muted">${esc(screen.id)} / ${esc(state.id)}</span></aside>\n` +
    '</body>\n</html>\n'
  );
}

function messagesPage(snapshot) {
  const codes = Object.keys(snapshot.codes).sort();
  const cards = codes
    .map((code) => {
      const e = snapshot.codes[code];
      return (
        `<article class="card" data-code="${esc(code)}"><code class="alert-code">${esc(code)}</code>` +
        `<p class="msg" data-message>${esc(e.message)}</p><p class="next muted" data-next-step>${esc(e.next_step)}</p></article>`
      );
    })
    .join('\n');
  return (
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error messages - prototype</title>\n' +
    '<link rel="stylesheet" href="tokens.css">\n<link rel="stylesheet" href="prototype.css">\n</head>\n' +
    '<body data-screen="messages" data-state="all">\n' +
    frame('guest', stackLarge(title('Error messages'), text(`Every code of the committed copy of the message table (${codes.length} codes), with its message and next step. The pages that show a core error in place use the same wording.`, 'muted'), `<div class="cards">\n${cards}\n</div>`), false) +
    '\n<aside class="proto-bar"><a href="index.html">Prototype index</a></aside>\n</body>\n</html>\n'
  );
}

function indexPage(defs, snapshot) {
  const rows = defs.screens
    .map(
      (s) =>
        `<h2 class="panel-title">${esc(s.title)} <span class="muted">${esc(s.route)}</span></h2><ul class="bullets">` +
        s.states.map((st) => `<li>${link(pageName(s.id, st.id), st.id)} <span class="muted">${esc(st.data)}</span></li>`).join('') +
        '</ul>',
    )
    .join('\n');
  const body =
    stackLarge(
      title('Prototype of the built screens'),
      text('A description of the screens of apps/web, one page per state. It is checked against the application: see docs/design/README.md. It opens from the file system and needs no server.', 'muted'),
      rows,
      `<h2 class="panel-title">Error messages</h2><ul class="bullets"><li>${link('messages.html', `All ${Object.keys(snapshot.codes).length} codes of the committed copy`)}</li></ul>`,
      `<h2 class="panel-title">Not built, so not drawn</h2><ul class="bullets">${defs.not_built.map((n) => `<li>${esc(n.id)} <span class="muted">(${esc(n.ticket)}) ${esc(n.what)}</span></li>`).join('')}</ul>`,
    );
  return (
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Prototype index</title>\n' +
    '<link rel="stylesheet" href="tokens.css">\n<link rel="stylesheet" href="prototype.css">\n</head>\n' +
    `<body data-screen="index" data-state="index">\n${frame('guest', body, false)}\n</body>\n</html>\n`
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The inventory file and the README table
// ---------------------------------------------------------------------------------------------------------------

export function inventory(defs) {
  return {
    _note:
      'Generated by docs/design/prototype/build.mjs. The screens are those of apps/web; docs/design/prototype/check.mjs --product compares this file with the application. Do not edit by hand.',
    source_of_truth: 'apps/web',
    screens: defs.screens.map((s) => ({
      id: s.id,
      title: s.title,
      route: s.route,
      source: s.source,
      data: s.data,
      states: s.states.map((st) => ({
        id: st.id,
        data: st.data,
        prototype: TICKET,
        page: pageName(s.id, st.id),
        built_by: BUILDER,
        anchors: st.anchors,
        codes: st.codes ?? [],
        shows_content: st.content === true,
      })),
    })),
    api_only: defs.api_only.map((a) => ({ id: a.id, what: a.what, route: a.route, prototype: null, built_by: 'api-only' })),
    not_built: defs.not_built.map((n) => ({ id: n.id, what: n.what, prototype: null, built_by: n.ticket, absent_in_product: n.absent_in_product })),
  };
}

const START = '<!-- inventory:start (generated by docs/design/prototype/build.mjs) -->';
const END = '<!-- inventory:end -->';

export function readmeTable(inv) {
  const lines = [START, '', '| Screen | State | What it shows | Page | Built by |', '| --- | --- | --- | --- | --- |'];
  for (const s of inv.screens)
    for (const st of s.states)
      lines.push(`| ${s.id} (\`${s.route}\`) | ${st.id} | ${st.data} | [${st.page}](prototype/${st.page}) | ${st.built_by} |`);
  for (const a of inv.api_only) lines.push(`| ${a.id} (\`${a.route}\`) | - | ${a.what} | none: API only | api-only |`);
  lines.push('', 'Specified and not built, so not drawn:', '', '| Item | What it is | Ticket |', '| --- | --- | --- |');
  for (const n of inv.not_built) lines.push(`| ${n.id} | ${n.what} | ${n.built_by} |`);
  lines.push('', END);
  return lines.join('\n');
}

export function applyReadme(current, inv) {
  const table_ = readmeTable(inv);
  const a = current.indexOf(START);
  const b = current.indexOf(END);
  if (a === -1 || b === -1) throw new Error('docs/design/README.md has no inventory markers');
  return current.slice(0, a) + table_ + current.slice(b + END.length);
}

// ---------------------------------------------------------------------------------------------------------------

/** The token variables of packages/ui/src/styles.css (its @theme block) as a :root block the pages can load from disk. */
export function tokensCss(root) {
  const css = fs.readFileSync(path.join(root, 'packages/ui/src/styles.css'), 'utf8');
  const block = /@theme static \{([\s\S]*?)\n\}/.exec(css);
  if (!block) throw new Error('packages/ui/src/styles.css has no @theme block');
  const lines = block[1].split('\n').map((l) => l.trim()).filter((l) => l.startsWith('--') && !l.includes('*: initial'));
  return `/* Generated by docs/design/prototype/build.mjs from the @theme block of packages/ui/src/styles.css. Do not edit by hand. */\n:root {\n${lines.map((l) => `  ${l}`).join('\n')}\n}\n`;
}

export function outputs(root) {
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, 'docs/design/prototype/messages.snapshot.json'), 'utf8'));
  const defs = definitions(snapshot);
  const files = new Map();
  for (const s of defs.screens)
    for (const st of s.states) files.set(`docs/design/prototype/${pageName(s.id, st.id)}`, page(s, st, st.body));
  files.set('docs/design/prototype/messages.html', messagesPage(snapshot));
  files.set('docs/design/prototype/index.html', indexPage(defs, snapshot));
  files.set('docs/design/prototype/tokens.css', tokensCss(root));
  const inv = inventory(defs);
  files.set('docs/design/screens.json', `${JSON.stringify(inv, null, 2)}\n`);
  const readmePath = path.join(root, 'docs/design/README.md');
  files.set('docs/design/README.md', applyReadme(fs.readFileSync(readmePath, 'utf8'), inv));
  return files;
}

function main() {
  const args = process.argv.slice(2);
  const rootAt = args.indexOf('--root');
  const root = rootAt === -1 ? path.resolve(HERE, '../../..') : path.resolve(args[rootAt + 1]);
  const files = outputs(root);
  const stale = [];
  for (const [rel, content] of files) {
    const full = path.join(root, rel);
    const have = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
    if (have !== content) {
      stale.push(rel);
      if (!args.includes('--check')) {
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
      }
    }
  }
  if (args.includes('--check')) {
    for (const rel of stale) console.error(`stale: ${rel}`);
    console.log(stale.length ? `${stale.length} of ${files.size} files differ from the build` : `build ok: ${files.size} files are as the build writes them`);
    process.exitCode = stale.length ? 1 : 0;
  } else {
    console.log(`wrote ${stale.length} of ${files.size} files`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
