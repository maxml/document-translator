// The suite of docs/design/prototype/check.mjs. Run from the repository root: pnpm test:tools.
// Every case works on a temporary copy of the files the check reads, so no case changes the repository. The pages
// themselves are checked against the application by apps/web/src/test/prototype/pages.test.tsx.
import { afterEach, expect, test } from '@jest/globals';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = process.cwd();
const CHECK = join(repo, 'docs/design/prototype/check.mjs');
const BUILD = join(repo, 'docs/design/prototype/build.mjs');
const P = 'docs/design/prototype';
const dirs = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'proto-check-'));
  dirs.push(dir);
  const skip = (src) => !/node_modules|\.next/.test(src);
  cpSync(join(repo, 'docs/design'), join(dir, 'docs/design'), { recursive: true, filter: skip });
  cpSync(join(repo, 'docs/backlog'), join(dir, 'docs/backlog'), { recursive: true });
  cpSync(join(repo, 'packages/ui/fonts'), join(dir, 'packages/ui/fonts'), { recursive: true });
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
const check = (dir, ...flags) => {
  const res = spawnSync('node', [CHECK, '--root', dir, ...flags], { cwd: repo, encoding: 'utf8' });
  return { status: res.status, out: res.stdout, err: res.stderr };
};
const rebuild = (dir) => spawnSync('node', [BUILD, '--root', dir], { cwd: repo, encoding: 'utf8' });
const red = (res, text) => {
  expect(res.status).toBe(1);
  expect(res.err).toContain(text);
};
const catalogue = (dir) => JSON.parse(read(dir, 'docs/design/messages.json'));

test('the committed prototype passes every check, in the repository itself', () => {
  const res = spawnSync('node', [CHECK, '--all'], { cwd: repo, encoding: 'utf8' });
  expect(res.stderr).toBe('');
  expect(res.status).toBe(0);
  expect(res.stdout).toMatch(/inventory: DT-041: \d+ screens, \d+ states/);
});

test('a copy of the prototype and the application passes every check', () => {
  expect(check(fixture(), '--all').status).toBe(0);
});

test('a button renamed, a text added, an alert with an expression title or a route added in apps/web turns the product check red', () => {
  const renamed = fixture();
  edit(renamed, 'apps/web/src/layers/features/auth/ui/CredentialsForm.tsx', "submit: 'Register'", "submit: 'Sign up'");
  red(check(renamed, '--product'), 'apps/web changed since the pages were rendered');
  const added = fixture();
  edit(added, 'apps/web/src/layers/features/job/ui/JobStatusView.tsx', '<Text variant="mono">{`Job ${id}`}</Text>', '<Text variant="mono">{`Job ${id}`}</Text><Text>Your file is being scanned for viruses.</Text>');
  red(check(added, '--product'), '"Your file is being scanned for viruses." of apps/web/src/layers/features/job/ui/JobStatusView.tsx is shown on no page');
  const expression = fixture();
  edit(expression, 'apps/web/src/layers/features/job/ui/JobStatusView.tsx', '<Text variant="mono">{`Job ${id}`}</Text>', "<Text variant=\"mono\">{`Job ${id}`}</Text><Alert severity=\"warning\" title={'Your plan limit is reached'}>Wait.</Alert>");
  red(check(expression, '--product'), '"Your plan limit is reached"');
  const route = fixture();
  write(route, 'apps/web/app/[locale]/settings/page.jsx', 'export default function Page() { return null; }\n');
  red(check(route, '--product'), 'the application has the route /en/settings');
  const lost = fixture();
  rmSync(join(lost, 'apps/web/app/[locale]/register'), { recursive: true });
  red(check(lost, '--product'), 'the inventory lists the route /en/register');
});

test('a comment or a change of layout in apps/web does not turn the product check red', () => {
  const dir = fixture();
  edit(dir, 'apps/web/src/layers/widgets/app-frame/ui/AppFrame.tsx', "/** The page chrome of the sign in and register screens. */", '// layout and comments only\n\n/** The page chrome of the sign in and register screens. */');
  expect(check(dir, '--product').status).toBe(0);
});

test('a page edited by hand, a page that nothing owns and a state that was dropped turn the links check red', () => {
  const edited = fixture();
  edit(edited, `${P}/translate--empty.html`, 'Choose a file, the language it is written in', 'Files up to 25 MB. Choose a file, the language it is written in');
  red(check(edited, '--links', '--prototype', 'DT-004'), 'translate--empty.html is not what the renderer wrote');
  const orphan = fixture();
  write(orphan, `${P}/sign-in--fake.html`, '<html><body>fake</body></html>');
  red(check(orphan, '--links', '--prototype', 'DT-004'), 'sign-in--fake.html is a page of no state');
  const dropped = fixture();
  rmSync(join(dropped, P, 'job--cancelled.html'));
  red(check(dropped, '--links', '--prototype', 'DT-004'), 'job--cancelled.html does not exist');
  red(check(dropped, '--states', 'job'), 'job/cancelled has no page');
});

test('a dead link fails the links check', () => {
  const dir = fixture();
  edit(dir, `${P}/sign-in--default.html`, '</main>', '<a href="no-such-page.html">gone</a></main>');
  red(check(dir, '--links', '--prototype', 'DT-004'), 'no-such-page.html');
});

test('a state removed from the manifest and its page deleted leaves a sentence of the application with no page', () => {
  const dir = fixture();
  const m = JSON.parse(read(dir, `${P}/states.json`));
  const gone = m.states.filter((s) => s.screen === 'job' && s.id === 'session-expired');
  m.states = m.states.filter((s) => !gone.includes(s));
  write(dir, `${P}/states.json`, JSON.stringify(m, null, 2));
  for (const s of gone) rmSync(join(dir, P, s.page));
  rebuild(dir);
  red(check(dir, '--states', 'job'), 'job/session-expired is not in the inventory');
});

test('an entry with a builder that is not a ticket, does not exist, or never names the screen fails the inventory', () => {
  const notATicket = fixture();
  edit(notATicket, `${P}/screens.config.json`, '"built_by": "DT-041",\n      "keyword": "sign in"', '"built_by": "soon",\n      "keyword": "sign in"');
  red(check(notATicket, '--inventory'), 'neither a ticket id nor api-only with a route');
  const missing = fixture();
  edit(missing, `${P}/screens.config.json`, '"built_by": "DT-041",\n      "keyword": "sign in"', '"built_by": "DT-999",\n      "keyword": "sign in"');
  red(check(missing, '--inventory'), 'docs/backlog has no such ticket');
  const wrong = fixture();
  edit(wrong, `${P}/screens.config.json`, '"ticket": "DT-077",\n      "keyword": "overview"', '"ticket": "DT-087",\n      "keyword": "overview"');
  red(check(wrong, '--inventory'), 'DT-087, and that ticket never mentions "overview"');
  const noRoute = fixture();
  edit(noRoute, `${P}/screens.config.json`, '"route": "GET /jobs/{id}/output"', '"route": ""');
  red(check(noRoute, '--inventory'), 'api-only download names no route');
});

test('the catalogue as generated now decides the messages check: a code added, a code removed, a generic message, new wording', () => {
  const added = fixture();
  const table = catalogue(added);
  table.codes.a_code_added_later = { message: 'A message added later.', next_step: 'Do the next thing.', origin: 'fragment', source: 'x' };
  write(added, 'docs/design/messages.json', JSON.stringify(table));
  red(check(added, '--messages'), 'a_code_added_later is in docs/design/messages.json and the errors page does not show it');
  const removed = fixture();
  const t2 = catalogue(removed);
  delete t2.codes.pdf_corrupt;
  write(removed, 'docs/design/messages.json', JSON.stringify(t2));
  red(check(removed, '--messages'), 'the errors page shows pdf_corrupt');
  const generic = fixture();
  const t3 = catalogue(generic);
  t3.codes.storage_full.message = 'Something went wrong. Please try again.';
  t3.codes.empty_file.message = 'An unexpected error occurred.';
  write(generic, 'docs/design/messages.json', JSON.stringify(t3));
  const res = check(generic, '--messages');
  red(res, 'storage_full has a generic message');
  expect(res.err).toContain('empty_file has a generic message');
  const reworded = fixture();
  const t4 = catalogue(reworded);
  t4.codes.storage_full.message = 'The store is full.';
  write(reworded, 'docs/design/messages.json', JSON.stringify(t4));
  red(check(reworded, '--messages'), 'storage_full is shown with other wording');
  const same = fixture();
  const t5 = catalogue(same);
  t5.codes.empty_file.next_step = t5.codes.storage_full.next_step;
  t5.codes.empty_file.message = t5.codes.storage_full.message;
  write(same, 'docs/design/messages.json', JSON.stringify(t5));
  red(check(same, '--messages'), 'have the same message and next step');
});

test('the source field after the target field, a reversed row or a limit outside an error fails the new translation states', () => {
  expect(check(fixture(), '--states', 'new-translation,result').status).toBe(0);
  const swapped = fixture();
  const page = read(swapped, `${P}/translate--empty.html`);
  write(swapped, `${P}/translate--empty.html`, page.replace('name="sourceLanguage"', 'name="TMP"').replace('name="targetLanguage"', 'name="sourceLanguage"').replace('name="TMP"', 'name="targetLanguage"'));
  red(check(swapped, '--states', 'new-translation'), 'the target language field is before the source language field');
  const reversed = fixture();
  edit(reversed, `${P}/translate--empty.html`, 'aria-label="New translation" class="flex flex-col', 'aria-label="New translation" class="flex-row-reverse flex flex-col');
  red(check(reversed, '--states', 'new-translation'), 'reverses or reorders a row');
  const limited = fixture();
  edit(limited, `${P}/translate--ready.html`, '</form>', '<p>Your plan limit is 25 MiB.</p></form>');
  red(check(limited, '--states', 'new-translation'), 'shows a limit outside an error message');
});

test('a result with no language origin or no improved count fails the result states', () => {
  const dir = fixture();
  edit(dir, `${P}/job--succeeded.html`, 'Ukrainian (chosen by you)', 'Ukrainian');
  red(check(dir, '--states', 'result'), 'does not show the language used and whether it was chosen or detected');
  const other = fixture();
  edit(other, `${P}/job--succeeded.html`, 'Parts of the text improved by the model', 'Parts improved');
  red(check(other, '--states', 'result'), 'does not show the count of parts the model improved');
});

test('a link to the administrator application, or a drawn screen that is listed as not built, fails the unbuilt screens check', () => {
  const dir = fixture();
  expect(check(dir, '--states', 'settings,admin-sign-in,admin-overview').status).toBe(0);
  edit(dir, `${P}/translate--empty.html`, '</main>', '<a href="admin/index.html">Admin</a></main>');
  red(check(dir, '--states', 'admin-overview'), 'links to the administrator application');
  const drawn = fixture();
  const m = JSON.parse(read(drawn, `${P}/states.json`));
  m.states.push({ screen: 'settings', id: 'default', data: 'x', page: 'settings--default.html', codes: [], sha: 'x' });
  write(drawn, `${P}/states.json`, JSON.stringify(m));
  red(check(drawn, '--states', 'settings'), 'settings is listed as not built but also drawn');
});

test('a raw colour, or content with no Ukrainian text, fails the tokens check', () => {
  const dir = fixture();
  expect(check(dir, '--tokens').status).toBe(0);
  edit(dir, `${P}/app.css`, 'unicode-range', 'color: #fafafa; unicode-range');
  red(check(dir, '--tokens'), 'raw colour value');
  const named = fixture();
  edit(named, `${P}/index.css`, 'a { color: var(--color-fg); }', 'a { color: white; }');
  red(check(named, '--tokens'), 'raw colour value');
  const latin = fixture();
  const page = read(latin, `${P}/job--succeeded-kept.html`).replace(/[Ѐ-ӿ]+/g, 'text');
  write(latin, `${P}/job--succeeded-kept.html`, page);
  red(check(latin, '--tokens'), 'no Ukrainian sample text');
});
