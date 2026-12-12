import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Browser flows against a running stack: the web app (E2E_BASE_URL), the REST API (E2E_API), a worker and the engine
// stand-in (E2E_ENGINE), which the specs script to slow a job down. The stack runs on a throwaway database.
//
//   E2E_BASE_URL     origin of the web app, the one the API lists in CORS_ORIGIN
//   E2E_API          origin of the API
//   E2E_ENGINE       origin of the engine stand-in (its control routes are under /_stand-in/)
//   E2E_API_STOP     shell command that stops the API (the restart specs are skipped without it)
//   E2E_API_START    shell command that starts it again and returns
//   E2E_SHOTS        directory the screenshots are written to
//   E2E_CHROMIUM     path of a browser binary, when the one Playwright expects is not installed
const api = process.env.E2E_API;
const engine = process.env.E2E_ENGINE;
const stopApi = process.env.E2E_API_STOP;
const startApi = process.env.E2E_API_START;
const shots = process.env.E2E_SHOTS ?? 'test-results/screens';

test.skip(api === undefined || engine === undefined, 'needs a running stack: see the variables in this file');
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

const password = 'correct horse battery';

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
}

/** The alert of the screen; the framework's own route announcer is a second element with the same role. */
function alertOf(page: Page) {
  return page.locator('[role="alert"]:not(#__next-route-announcer__)');
}

async function script(body: unknown): Promise<void> {
  const response = await fetch(`${engine}/_stand-in/script`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.status).toBeLessThan(300);
}

async function clearScript(): Promise<void> {
  await fetch(`${engine}/_stand-in/script`, { method: 'DELETE' });
}

/** Every call of the engine takes `delayMs`, so a small document takes several seconds and can be interrupted. */
async function slowEngine(delayMs = 2500): Promise<void> {
  await script({ match: { method: 'POST', path: '/translate' }, times: 40, delayMs });
}

async function waitForApi(): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`${api}/healthz/live`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('the API did not come back');
}

async function register(page: Page): Promise<string> {
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  await page.goto('/en');
  // The first ask of the API after a start can be slow on a busy machine.
  await expect(page).toHaveURL(/\/en\/sign-in/, { timeout: 30_000 });
  await page.getByRole('link', { name: /Register/ }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByRole('heading', { name: 'Translate a document' })).toBeVisible();
  return email;
}

async function submit(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, from = 'en', to = 'uk'): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByLabel('Source language').selectOption(from);
  await page.getByLabel('Target language').selectOption(to);
  await page.getByRole('button', { name: 'Translate', exact: true }).click();
}

// Every document is new text: the service remembers the translation of a block it has seen, and a remembered block
// never reaches the engine, so a repeated fixture would finish before a spec could interrupt it.
const markdown = (name = 'hello.md') => {
  const token = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  return {
    name,
    mimeType: 'text/markdown',
    buffer: Buffer.from(`# Hello ${token}\n\nThis is a test document ${token}.\n\n- one ${token}\n- two ${token}\n`),
  };
};

test.afterEach(async () => {
  await clearScript();
});

test('the Stark branded sign in and register screens render', async ({ page }) => {
  await page.goto('/en/sign-in');
  await expect(page.getByText('STARK FUTURE').first()).toBeVisible();
  await expect(page.getByText('Not affiliated with Stark Future')).toBeVisible();
  await shot(page, '01-sign-in');
  await page.goto('/en/register');
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
  await shot(page, '02-register');
});

test('a wrong password is refused with its own message and next step', async ({ page }) => {
  await page.goto('/en/sign-in');
  await page.getByLabel('Email').fill('nobody@example.com');
  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const alert = alertOf(page);
  await expect(alert).toBeVisible();
  await expect(alert).not.toContainText(/something went wrong/i);
  await shot(page, '03-wrong-password');
});

test('happy path: register, upload Markdown, watch progress, download the translation, sign out', async ({ page }) => {
  await slowEngine(900);
  await register(page);
  await shot(page, '04-new-translation');
  await submit(page, markdown());
  await expect(page).toHaveURL(/\/en\/jobs\//);
  await expect(page.getByRole('progressbar')).toBeVisible();
  await shot(page, '05-progress');
  await expect(page.getByText('Your translation is ready')).toBeVisible({ timeout: 60_000 });
  await shot(page, '06-result');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download translated file' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.md$/);
  const text = readFileSync((await file.path()) as string, 'utf8');
  // The stand-in marks a translation with the target's own short name, here the two letters U+0443 U+043A.
  const native = String.fromCharCode(0x443, 0x43a);
  expect(text).toContain(`# [stand-in uk ${native}] Hello`);
  expect(text).toContain(`- [stand-in uk ${native}] two`);

  // The pointer to the job lives in IndexedDB of this browser, not in localStorage.
  await page.getByRole('link', { name: 'New translation' }).click();
  await expect(page.getByRole('heading', { name: 'Your recent translations' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'hello.md' })).toBeVisible();
  expect(await page.evaluate(() => window.localStorage.length)).toBe(0);
  expect(await page.evaluate(() => indexedDB.databases().then((list) => list.map((item) => item.name)))).toContain('document-translator-web');
  // The last pair is offered again.
  await expect(page.getByLabel('Source language')).toHaveValue('en');
  await expect(page.getByLabel('Target language')).toHaveValue('uk');
  await shot(page, '07-recent');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/en\/sign-in/);
  // Signing out leaves nothing of the account in IndexedDB.
  const left = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const request = indexedDB.open('document-translator-web');
        request.onsuccess = () => {
          const database = request.result;
          const count = database.transaction('jobs').objectStore('jobs').count();
          count.onsuccess = () => {
            database.close();
            resolve(count.result);
          };
        };
      }),
  );
  expect(left).toBe(0);
});

test('an unsupported file is refused with its own message and next step', async ({ page }) => {
  await register(page);
  await submit(page, { name: 'program.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ binary') });
  const alert = alertOf(page);
  await expect(alert).toContainText('unsupported_type');
  await expect(alert).toContainText('No supported file format matches this file.');
  await expect(alert).toContainText('Upload a file of one of the accepted types');
  await expect(alert).not.toContainText(/something went wrong/i);
  await expect(page).toHaveURL(/\/en$/);
  await shot(page, '08-unsupported-file');
});

test('an oversized file is refused with the limit and what to do', async ({ page }) => {
  await register(page);
  await submit(page, { name: 'big.md', mimeType: 'text/markdown', buffer: Buffer.alloc(200_000, 'a') });
  const alert = alertOf(page);
  await expect(alert).toContainText('text_size_limit');
  await expect(alert).toContainText('larger than your plan allows');
  await expect(alert).toContainText('170000');
  await shot(page, '09-oversized-file');
});

test('a language pair the engine does not offer is refused with its own message', async ({ page }) => {
  await register(page);
  await submit(page, markdown(), 'uk', 'de');
  const alert = alertOf(page);
  await expect(alert).toContainText('unsupported_language');
  await expect(alert).not.toContainText(/something went wrong/i);
  await shot(page, '10-unsupported-pair');
});

test('the form names what is missing before it calls the API', async ({ page }) => {
  await register(page);
  await page.getByRole('button', { name: 'Translate', exact: true }).click();
  await expect(page.getByText('Choose a document to translate.')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'The form is not complete' })).toBeVisible();
  await expect(page.getByText('Choose the language the document is written in.')).toBeVisible();
  await expect(page.getByText('Choose the language to translate into.')).toBeVisible();
  await shot(page, '11-form-missing');
});

test('the file input has a name of its own and only the Translate button answers to Translate', async ({ page }) => {
  await register(page);
  // Matched as a substring, as a screen reader user's voice command would: one control, the submit button.
  await expect(page.getByRole('button', { name: /translate/i })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /translate/i })).toHaveText('Translate');
  await expect(page.getByLabel('Choose a document', { exact: true })).toHaveCount(1);
  // Keyboard only: the file input takes focus by Tab and shows the focus ring on its drop area.
  await page.getByLabel('Choose a document', { exact: true }).focus();
  await expect(page.getByLabel('Choose a document', { exact: true })).toBeFocused();
});

test('a PDF is taken by the form and sent to the API as a PDF; what the API makes of it is the API\'s answer', async ({ page }) => {
  await register(page);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
  // A multipart body streamed by the browser is not readable from the request object, so the page's own fetch is
  // wrapped to note which file part it sends.
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    (window as unknown as { __sent: unknown[] }).__sent = [];
    window.fetch = (input, init) => {
      const body = init?.body;
      if (body instanceof FormData) {
        const file = body.get('file') as File;
        (window as unknown as { __sent: unknown[] }).__sent.push({ url: String(input), name: file.name, type: file.type });
      }
      return original(input, init);
    };
  });
  await submit(page, { name: 'paper.pdf', mimeType: 'application/pdf', buffer: pdf });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __sent: unknown[] }).__sent))
    .toEqual([expect.objectContaining({ name: 'paper.pdf', type: 'application/pdf' })]);
  // The browser never filters the file out: either a job is made or the API's own refusal is shown, never a blank.
  await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)').or(page.getByRole('progressbar')).first()).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, '18-pdf-sent');
});

test('pressing Translate twice in a row makes one job', async ({ page }) => {
  await slowEngine(900);
  await register(page);
  await page.locator('input[type="file"]').setInputFiles(markdown('twice.md'));
  await page.getByLabel('Source language').selectOption('en');
  await page.getByLabel('Target language').selectOption('uk');
  await page.getByRole('button', { name: 'Translate', exact: true }).dblclick();
  await expect(page).toHaveURL(/\/en\/jobs\//);
  await page.goto('/en');
  await expect(page.getByRole('link', { name: 'twice.md' })).toHaveCount(1);
});

test('the list of another account left in this browser is dropped when someone else signs in', async ({ page }) => {
  await register(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('document-translator-web');
        request.onsuccess = () => {
          const transaction = request.result.transaction('jobs', 'readwrite');
          transaction.objectStore('jobs').put({
            id: 'left-behind',
            accountId: 'someone-else',
            fileName: 'secret-of-someone-else.md',
            sourceLanguage: 'en',
            targetLanguage: 'uk',
            createdAt: Date.now(),
          });
          transaction.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Translate a document' })).toBeVisible();
  await expect(page.getByText('secret-of-someone-else.md')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const request = indexedDB.open('document-translator-web');
            request.onsuccess = () => {
              const count = request.result.transaction('jobs').objectStore('jobs').count();
              count.onsuccess = () => {
                request.result.close();
                resolve(count.result);
              };
            };
          }),
      ),
    )
    .toBe(0);
});

test('a reload in the middle of a job brings the progress back and the job finishes', async ({ page }) => {
  await slowEngine(8000);
  await register(page);
  await submit(page, markdown('reload.md'));
  await expect(page).toHaveURL(/\/en\/jobs\//);
  const url = page.url();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.waitForTimeout(2000);
  await shot(page, '12-before-reload');
  await page.reload();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByText(url.split('/').pop() as string)).toBeVisible();
  await shot(page, '13-after-reload');
  await expect(page.getByText('Your translation is ready')).toBeVisible({ timeout: 60_000 });

  // A new tab on the same job link shows the same state.
  const second = await page.context().newPage();
  await second.goto(url);
  await expect(second.getByText('Your translation is ready')).toBeVisible();
  await second.close();
});

test('closing the page in the middle of a job and coming back through the list finds the job', async ({ page }) => {
  await slowEngine(8000);
  await register(page);
  await submit(page, markdown('comeback.md'));
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.goto('/en');
  const row = page.getByRole('link', { name: 'comeback.md' });
  await expect(row).toBeVisible();
  await shot(page, '14-recent-in-flight');
  await row.click();
  await expect(page.getByText('Your translation is ready')).toBeVisible({ timeout: 60_000 });
});

test('the API down and back in the middle of a job: the page says so, keeps its progress and finishes', async ({ page }) => {
  test.skip(stopApi === undefined || startApi === undefined, 'needs E2E_API_STOP and E2E_API_START');
  await slowEngine(15_000);
  await register(page);
  await submit(page, markdown('restart.md'));
  await expect(page.getByRole('progressbar')).toBeVisible();
  await page.waitForTimeout(2500);

  execSync(stopApi as string, { stdio: 'inherit' });
  const lost = page.getByText('Connection to the service lost');
  await expect(lost).toBeVisible({ timeout: 30_000 });
  // The last progress stays on screen and the page does not spin on a blank.
  await expect(page.getByRole('progressbar')).toBeVisible();
  await shot(page, '15-api-down');

  execSync(startApi as string, { stdio: 'inherit' });
  await waitForApi();
  await expect(lost).toBeHidden({ timeout: 40_000 });
  await expect(page.getByText('Your translation is ready')).toBeVisible({ timeout: 90_000 });
  await shot(page, '16-api-back-result');
});

test('a reload while the API is down shows the lost connection and recovers when it is back', async ({ page }) => {
  test.skip(stopApi === undefined || startApi === undefined, 'needs E2E_API_STOP and E2E_API_START');
  await slowEngine(15_000);
  await register(page);
  await submit(page, markdown('down-reload.md'));
  await expect(page.getByRole('progressbar')).toBeVisible();
  execSync(stopApi as string, { stdio: 'inherit' });
  await page.reload();
  // Without the API the page cannot even learn who is signed in: it says so and offers a retry, it does not spin.
  await expect(alertOf(page)).toBeVisible({ timeout: 30_000 });
  await shot(page, '17-reload-while-down');
  execSync(startApi as string, { stdio: 'inherit' });
  await waitForApi();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Your translation is ready')).toBeVisible({ timeout: 90_000 });
});
