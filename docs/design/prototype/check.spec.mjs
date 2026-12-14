// The suite of docs/design/prototype/check.mjs. Run from the repository root: pnpm test:tools.
// Every case works on a temporary copy of the files the check reads, so no case changes the repository.
import { afterEach, expect, test } from '@jest/globals';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = process.cwd();
const CHECK = join(repo, 'docs/design/prototype/check.mjs');
const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'proto-check-'));
  dirs.push(dir);
  const skip = (src) => !/node_modules|\.next/.test(src);
  cpSync(join(repo, 'docs/design'), join(dir, 'docs/design'), { recursive: true, filter: skip });
  mkdirSync(join(dir, 'packages/ui/src'), { recursive: true });
  cpSync(join(repo, 'packages/ui/src/styles.css'), join(dir, 'packages/ui/src/styles.css'));
  for (const d of ['src', 'app', 'lib']) cpSync(join(repo, 'apps/web', d), join(dir, 'apps/web', d), { recursive: true, filter: skip });
  return dir;
}
const read = (dir, rel) => readFileSync(join(dir, rel), 'utf8');
const write = (dir, rel, text) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const edit = (dir, rel, from, to) => {
  const text = read(dir, rel);
  if (!text.includes(from)) throw new Error(`${rel} does not contain ${from}`);
  write(dir, rel, text.replace(from, to));
};
const P = 'docs/design/prototype';
function check(dir, ...flags) {
  const res = spawnSync('node', [CHECK, '--root', dir, ...flags], { cwd: repo, encoding: 'utf8' });
  return { status: res.status, out: res.stdout, err: res.stderr };
}
const red = (res, text) => {
  expect(res.status).toBe(1);
  expect(res.err).toContain(text);
};

test('the committed prototype passes every check, in the repository itself', () => {
  const res = spawnSync('node', [CHECK, '--all'], { cwd: repo, encoding: 'utf8' });
  expect(res.stderr).toBe('');
  expect(res.status).toBe(0);
  expect(res.stdout).toMatch(/inventory: DT-041: \d+ screens, \d+ states/);
});

test('a copy of the prototype and the application passes every check', () => {
  expect(check(fixture(), '--all').status).toBe(0);
});

test('a fixture with a missing state fails the job states and the links', () => {
  const dir = fixture();
  rmSync(join(dir, P, 'job--cancelled.html'));
  red(check(dir, '--states', 'job'), 'job/cancelled has no page');
  red(check(dir, '--links', '--prototype', 'DT-004'), 'job--cancelled.html does not exist');
});

test('a fixture with a dead link fails the links', () => {
  const dir = fixture();
  edit(dir, `${P}/sign-in--default.html`, '</main>', '<a href="no-such-page.html">gone</a></main>');
  red(check(dir, '--links', '--prototype', 'DT-004'), 'no-such-page.html');
});

test('an entry with no built_by, or a built_by that is not a ticket, fails the inventory', () => {
  const dir = fixture();
  const inv = JSON.parse(read(dir, 'docs/design/screens.json'));
  delete inv.screens[0].states[0].built_by;
  write(dir, 'docs/design/screens.json', JSON.stringify(inv));
  red(check(dir, '--inventory'), 'neither a ticket id nor api-only with a route');
  inv.screens[0].states[0].built_by = 'api-only';
  write(dir, 'docs/design/screens.json', JSON.stringify(inv));
  red(check(dir, '--inventory'), 'api-only and names no route');
});

test('a generic message in the committed copy fails the messages check', () => {
  const dir = fixture();
  const code = 'storage_full';
  const snapshot = JSON.parse(read(dir, `${P}/messages.snapshot.json`));
  const before = snapshot.codes[code].message;
  snapshot.codes[code].message = 'Something went wrong.';
  write(dir, `${P}/messages.snapshot.json`, JSON.stringify(snapshot));
  edit(dir, `${P}/messages.html`, `<p class="msg" data-message>${before}</p>`, '<p class="msg" data-message>Something went wrong.</p>');
  red(check(dir, '--messages'), 'storage_full has a generic message');
});

test('an entry of the committed copy that no page shows fails the messages check', () => {
  const dir = fixture();
  const html = read(dir, `${P}/messages.html`).replace(/<article class="card" data-code="storage_full">[\s\S]*?<\/article>\n?/, '');
  write(dir, `${P}/messages.html`, html);
  red(check(dir, '--messages'), 'storage_full is in the committed copy and no page shows it');
});

test('every entry of the committed copy is shown with a specific message and a next step, and a fixture table with one more code leaves the check green', () => {
  const dir = fixture();
  const snapshot = JSON.parse(read(dir, `${P}/messages.snapshot.json`));
  const res = check(dir, '--messages');
  expect(res.status).toBe(0);
  expect(res.out).toContain(`${Object.keys(snapshot.codes).length} entries of the committed copy shown`);
  for (const entry of Object.values(snapshot.codes)) {
    expect(entry.message.length).toBeGreaterThan(10);
    expect(entry.next_step.length).toBeGreaterThan(0);
    expect(entry.next_step).not.toBe(entry.message);
  }
  // A later ticket adds a code through its fragment: the generated table gets one more entry and one is reworded.
  const table = JSON.parse(read(dir, 'docs/design/messages.json'));
  table.codes.a_code_added_later = { message: 'A message added later.', next_step: 'Do the next thing.', origin: 'fragment', source: 'x' };
  table.codes.storage_full.message = 'The store is full.';
  write(dir, 'docs/design/messages.json', JSON.stringify(table));
  expect(check(dir, '--messages').status).toBe(0);
  const product = check(dir, '--product');
  expect(product.status).toBe(0);
  expect(product.out).toContain('1 codes more and 1 reworded');
  expect(check(dir, '--all').status).toBe(0);
});

test('a code that leaves the generated table fails the product check', () => {
  const dir = fixture();
  const table = JSON.parse(read(dir, 'docs/design/messages.json'));
  delete table.codes.pdf_corrupt;
  write(dir, 'docs/design/messages.json', JSON.stringify(table));
  red(check(dir, '--product'), 'pdf_corrupt');
});

test('a text of a state that leaves the application fails the product check', () => {
  const dir = fixture();
  edit(dir, 'apps/web/src/layers/features/job/ui/JobStatusView.tsx', 'Loading the translation...', 'Please wait...');
  red(check(dir, '--product'), '"Loading the translation..." of job/loading is not in the source of the screen');
});

test('a screen that the application gains, or loses, fails the product check', () => {
  const dir = fixture();
  write(dir, 'apps/web/app/[locale]/history/page.tsx', 'export default function Page() { return null; }\n');
  red(check(dir, '--product'), 'the application has the route /en/history');
  const other = fixture();
  rmSync(join(other, 'apps/web/app/[locale]/register'), { recursive: true });
  red(check(other, '--product'), 'the inventory lists the route /en/register');
});

test('an alert the application renders and the prototype lacks fails the product check', () => {
  const dir = fixture();
  edit(
    dir,
    'apps/web/src/layers/features/job/ui/JobStatusView.tsx',
    '<Alert severity="info" code="cancelled" title="This translation was cancelled">',
    '<Alert severity="info" code="cancelled" title="This translation was cancelled on request">',
  );
  red(check(dir, '--product'), 'renders an alert titled "This translation was cancelled on request"');
});

test('a job state the application gains fails the job states', () => {
  const dir = fixture();
  edit(dir, 'apps/web/src/layers/shared/api/translator.ts', "  cancelled: 'Cancelled',", "  cancelled: 'Cancelled',\n  paused: 'Paused',");
  red(check(dir, '--states', 'job'), 'job state "paused"');
});

test('something specified and not built that the application gains fails the product check', () => {
  const dir = fixture();
  edit(dir, 'apps/web/src/layers/widgets/app-frame/ui/AppFrame.tsx', '<SignOutButton />', '<SignOutButton /><TextLink href="/en/settings">Settings</TextLink>');
  red(check(dir, '--product'), 'now contains "Settings"');
});

test('the source field after the target field, a reversed row or a limit outside an error fails the new translation states', () => {
  const dir = fixture();
  expect(check(dir, '--states', 'new-translation,result').status).toBe(0);
  const page = read(dir, `${P}/translate--empty.html`);
  const swapped = fixture();
  write(swapped, `${P}/translate--empty.html`, page.replace('name="sourceLanguage"', 'name="TMP"').replace('name="targetLanguage"', 'name="sourceLanguage"').replace('name="TMP"', 'name="targetLanguage"'));
  red(check(swapped, '--states', 'new-translation'), 'the target language field is before the source language field');
  const reversed = fixture();
  edit(reversed, `${P}/prototype.css`, '.row {', '.row { flex-direction: row-reverse;');
  red(check(reversed, '--states', 'new-translation'), 'reverses or reorders a row');
  const limited = fixture();
  edit(limited, `${P}/translate--ready.html`, '</form>', '<p class="text-muted">Your plan limit is 25 MiB.</p></form>');
  red(check(limited, '--states', 'new-translation'), 'shows a limit outside an error message');
});

test('a result with no language origin or no improved count fails the result states', () => {
  const dir = fixture();
  edit(dir, `${P}/job--succeeded.html`, 'English (chosen by you)', 'English');
  red(check(dir, '--states', 'result'), 'does not show the language used and whether it was chosen or detected');
  const other = fixture();
  edit(other, `${P}/job--succeeded.html`, '<td>Parts of the text improved by the model</td><td>3</td>', '');
  red(check(other, '--states', 'result'), 'does not show the count of parts the model improved');
});

test('a link from a page to the administrator application fails the unbuilt screens check', () => {
  const dir = fixture();
  expect(check(dir, '--states', 'settings,admin-sign-in,admin-overview').status).toBe(0);
  edit(dir, `${P}/translate--empty.html`, '</main>', '<a href="admin/index.html">Admin</a></main>');
  red(check(dir, '--states', 'admin-overview'), 'links to the administrator application');
});

test('a raw colour, or content with no Ukrainian text, fails the tokens check', () => {
  const dir = fixture();
  expect(check(dir, '--tokens').status).toBe(0);
  edit(dir, `${P}/prototype.css`, 'color: var(--color-fg-muted); font-size: var(--text-label); }', 'color: #fafafa; font-size: var(--text-label); }');
  red(check(dir, '--tokens'), 'raw colour value');
  const named = fixture();
  edit(named, `${P}/prototype.css`, '.link { color: var(--color-fg); }', '.link { color: white; }');
  red(check(named, '--tokens'), 'raw colour value');
  const latin = fixture();
  edit(latin, `${P}/job--succeeded-kept.html`, 'Не забудьте перевірити посилання на джерела в кінці розділу.', 'Remember to check the links.');
  edit(latin, `${P}/job--succeeded-kept.html`, 'Подяка: вдячні всім, хто допоміг із записом лекції у Львові.', 'Thanks to all.');
  edit(latin, `${P}/job--succeeded-kept.html`, 'Запис «Київ, 2025» залишено без змін, бо це назва видання.', 'Kept as is.');
  red(check(latin, '--tokens'), 'no Ukrainian sample text');
});

test('pages that are not what the build writes fail the links check', () => {
  const dir = fixture();
  edit(dir, `${P}/job--queued.html`, 'Waiting for a free worker', 'Waiting');
  red(check(dir, '--links', '--prototype', 'DT-004'), 'is not what build.mjs writes');
});
