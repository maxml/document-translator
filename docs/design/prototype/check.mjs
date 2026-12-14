// Checks of the screen prototype against its inventory and against the application it describes (apps/web).
//
// The pages are the real components of apps/web rendered in each state by apps/web/src/test/prototype/pages.test.tsx
// (that suite is the check that a page is what the application renders). This script reads what the suite wrote and
// what the application is, and fails when they part.
//
//   node docs/design/prototype/check.mjs --inventory
//   node docs/design/prototype/check.mjs --links --prototype DT-004
//   node docs/design/prototype/check.mjs --states job
//   node docs/design/prototype/check.mjs --states new-translation,result
//   node docs/design/prototype/check.mjs --states settings,admin-sign-in,admin-overview
//   node docs/design/prototype/check.mjs --messages
//   node docs/design/prototype/check.mjs --product
//   node docs/design/prototype/check.mjs --tokens
//   node docs/design/prototype/check.mjs --all
// `--root <dir>` checks another tree with the same layout. Exit 0: every check that was asked for passed; 1: a finding
// (each is printed); 2: the check could not run.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { outputs } from './build.mjs';
import { PROTO, collapse, productFiles, productHash, sha, stripComments, walk } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const root = value('--root') ? path.resolve(value('--root')) : path.resolve(HERE, '../../..');

const problems = [];
const notes = [];
const fail = (message) => problems.push(message);

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const json = (rel) => JSON.parse(read(rel));
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');
// The text a person reads on a page, and the words of the attributes a screen reader reads.
const pageText = (html) =>
  collapse(
    unescape(
      html
        .replace(/<(head|script|style|aside)[\s\S]*?<\/\1>/g, ' ')
        .replace(/<[^>]+>/g, (tag) => ` ${[...tag.matchAll(/(?:aria-label|alt|title|placeholder)="([^"]*)"/g)].map((m) => m[1]).join(' ')} `),
    ),
  );

const config = () => json(`${PROTO}/screens.config.json`);
const manifest = () => json(`${PROTO}/states.json`);
const inv = () => json('docs/design/screens.json');
const pageOf = (st) => (exists(`${PROTO}/${st.page}`) ? read(`${PROTO}/${st.page}`) : null);
const allStates = (i) => i.screens.flatMap((s) => s.states.map((st) => ({ screen: s, ...st })));
const TICKET_ID = /^DT-\d{3}$/;

/** A ticket id names a file of docs/backlog whose text calls the screen by `keyword`. */
function ticketNames(ticket, keyword, label) {
  if (!TICKET_ID.test(ticket ?? '')) {
    fail(`inventory: ${label} has built_by ${JSON.stringify(ticket)}, which is neither a ticket id nor api-only with a route`);
    return false;
  }
  const file = walk(root, 'docs/backlog', (f) => path.posix.basename(f).startsWith(`${ticket}-`))[0];
  if (!file) {
    fail(`inventory: ${label} is built by ${ticket}, and docs/backlog has no such ticket`);
    return false;
  }
  if (!read(file).toLowerCase().includes(keyword.toLowerCase())) {
    fail(`inventory: ${label} is built by ${ticket}, and that ticket never mentions "${keyword}"`);
    return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------------------ --inventory

function checkInventory() {
  const c = config();
  const m = manifest();
  const i = inv();
  const counts = new Map();
  const bump = (builder, screen, states) => {
    const e = counts.get(builder) ?? { screens: new Set(), states: 0 };
    counts.set(builder, e);
    if (screen) e.screens.add(screen);
    e.states += states;
  };
  const known = new Set(c.built.map((s) => s.id));
  for (const s of c.built) {
    const states = m.states.filter((st) => st.screen === s.id);
    if (!states.length) fail(`inventory: screen ${s.id} has no rendered state`);
    if (ticketNames(s.built_by, s.keyword, `screen ${s.id}`)) bump(s.built_by, s.id, states.length);
  }
  for (const st of m.states) if (!known.has(st.screen)) fail(`inventory: state ${st.screen}/${st.id} belongs to a screen that is not in screens.config.json`);
  for (const a of c.api_only) {
    if (typeof a.route !== 'string' || !a.route) fail(`inventory: api-only ${a.id} names no route`);
    else bump('api-only', null, 1);
  }
  for (const n of c.not_built) ticketNames(n.ticket, n.keyword, `not built ${n.id}`);
  for (const [builder, e] of [...counts].sort()) notes.push(`inventory: ${builder}: ${e.screens.size} screens, ${e.states} states`);
  // The inventory file, the index page and the README table are what the build writes from those inputs.
  for (const [rel, content] of outputs(root)) if (!exists(rel) || read(rel) !== content) fail(`inventory: ${rel} is not what build.mjs writes (run node docs/design/prototype/build.mjs)`);
  for (const s of i.screens) for (const st of s.states) if (!TICKET_ID.test(st.built_by) && st.built_by !== 'api-only') fail(`inventory: ${s.id}/${st.id} has built_by ${JSON.stringify(st.built_by)}`);
}

// ------------------------------------------------------------------------------------------------ --links

function checkLinks(ticket) {
  const i = inv();
  const pages = new Set(walk(root, PROTO, (f) => f.endsWith('.html')).map((f) => path.posix.basename(f)));
  for (const st of allStates(i)) {
    if (st.prototype === ticket && !pages.has(st.page)) fail(`links: ${st.screen.id}/${st.id} names ${ticket} in prototype but ${st.page} does not exist`);
  }
  const listed = new Set(['index.html', ...allStates(i).map((st) => st.page)]);
  for (const p of pages) if (!listed.has(p)) fail(`links: ${p} is a page of no state of the inventory`);
  let links = 0;
  for (const p of pages) {
    const html = read(`${PROTO}/${p}`);
    for (const m of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      links += 1;
      if (!exists(path.posix.join(PROTO, target.split('#')[0]))) fail(`links: ${p} links to ${target}, which does not exist`);
    }
  }
  if (!exists(`${PROTO}/app.css`)) fail('links: app.css is missing');
  else
    for (const m of read(`${PROTO}/app.css`).matchAll(/url\(['"]?([^'")]+)['"]?\)/g)) {
      if (/^(data:|https?:)/.test(m[1])) continue;
      links += 1;
      if (!exists(path.posix.join(PROTO, m[1]))) fail(`links: app.css refers to ${m[1]}, which does not exist`);
    }
  // A page is what the renderer wrote: a hand edit, a page that was added and a state that was dropped all differ.
  const m = manifest();
  for (const st of m.states) {
    const html = pageOf(st);
    if (html !== null && sha(html) !== st.sha) fail(`links: ${st.page} is not what the renderer wrote (edited by hand?)`);
  }
  if (exists(`${PROTO}/app.css`) && sha(read(`${PROTO}/app.css`)) !== m.css_sha) fail('links: app.css is not what the renderer wrote');
  notes.push(`links: ${pages.size} pages, ${links} links followed`);
}

// ------------------------------------------------------------------------------------------------ --states

const STATE_OF_LABEL = {
  received: 'received',
  checking: 'checking',
  queued: 'queued',
  running: 'running-percent',
  succeeded: 'succeeded',
  failed: 'failed',
  cancelled: 'cancelled',
};
const IN_FLIGHT = new Set(['received', 'checking', 'queued', 'running']);

function productLabels() {
  const text = read('apps/web/src/layers/shared/api/translator.ts');
  const block = /STATE_LABEL[^=]*=\s*\{([\s\S]*?)\};/.exec(text);
  if (!block) throw new Error('STATE_LABEL not found in apps/web');
  return Object.fromEntries([...block[1].matchAll(/(\w+):\s*'([^']*)'/g)].map((m) => [m[1], m[2]]));
}

function stateHtml(i, screenId, id) {
  const st = allStates(i).find((s) => s.screen.id === screenId && s.id === id);
  if (!st) {
    fail(`states: ${screenId}/${id} is not in the inventory`);
    return null;
  }
  const html = pageOf(st);
  if (html === null) fail(`states: ${screenId}/${id} has no page ${st.page}`);
  return html;
}

function checkJob(i) {
  const labels = productLabels();
  const recent = stateHtml(i, 'translate', 'recent-jobs');
  const recentText = recent === null ? '' : pageText(recent);
  for (const [state, id] of Object.entries(STATE_OF_LABEL)) {
    const html = stateHtml(i, 'job', id);
    if (html === null) continue;
    if (!labels[state]) fail(`states: the application has no label for job state ${state}`);
    else if (!(IN_FLIGHT.has(state) ? pageText(html) : recentText).includes(labels[state]))
      fail(`states: the application's label "${labels[state]}" of the job state ${state} is not shown by ${IN_FLIGHT.has(state) ? `job/${id}` : 'translate/recent-jobs'}`);
  }
  for (const state of Object.keys(labels)) if (!(state in STATE_OF_LABEL)) fail(`states: the application has job state "${state}" that the prototype does not show`);
  for (const id of ['loading', 'running-unknown-total', 'running-slow', 'reconnecting', 'succeeded-kept', 'nothing-translated', 'not-found', 'session-expired', 'failed-no-reason']) stateHtml(i, 'job', id);
  const percent = stateHtml(i, 'job', 'running-percent');
  if (percent && !/role="progressbar"[^>]*aria-valuenow="\d+"|aria-valuenow="\d+"[^>]*role="progressbar"/.test(percent)) fail('states: job/running-percent shows no percent');
  const failed = stateHtml(i, 'job', 'failed');
  if (failed && !/<code[^>]*>[a-z_]+<\/code>/.test(failed)) fail('states: job/failed shows no error code');
  const kept = stateHtml(i, 'job', 'succeeded-kept');
  if (kept && !pageText(kept).includes('Parts of the text that stayed in the source language')) fail('states: job/succeeded-kept lists no kept parts');
}

function checkNewTranslationAndResult(i, which) {
  if (which.has('new-translation')) {
    const html = stateHtml(i, 'translate', 'empty');
    if (html) {
      const form = /<form[\s\S]*?<\/form>/.exec(html)?.[0] ?? '';
      const a = form.indexOf('name="sourceLanguage"');
      const b = form.indexOf('name="targetLanguage"');
      if (a === -1 || b === -1) fail('states: the new translation form lacks the source or the target language field');
      else if (a > b) fail('states: the target language field is before the source language field');
      if (!/type="file"/.test(form)) fail('states: the new translation form has no file field');
      if (/row-reverse|column-reverse|[ "]order-/.test(form)) fail('states: the new translation form reverses or reorders a row');
    }
    for (const st of allStates(i).filter((s) => s.screen.id === 'translate')) {
      const page = pageOf(st);
      if (page === null) continue;
      const outside = page.replace(/<div[^>]*role="(?:alert|status)"[\s\S]*?<\/code><\/div>|<div[^>]*role="(?:alert|status)"[\s\S]*?<\/div><\/div>/g, ' ');
      if (/\blimits?\b/i.test(pageText(outside))) fail(`states: translate/${st.id} shows a limit outside an error message`);
    }
  }
  if (which.has('result')) {
    let checked = 0;
    for (const st of allStates(i).filter((s) => s.screen.id === 'job' && s.id.startsWith('succeeded'))) {
      const page = pageOf(st);
      if (page === null) continue;
      checked += 1;
      const text = pageText(page);
      if (!/Source language (?:[A-Z][a-z]+ \((?:chosen by you|detected automatically|origin not reported)\)|Not reported)/.test(text))
        fail(`states: job/${st.id} does not show the language used and whether it was chosen or detected`);
      if (!/Parts of the text improved by the model \d+/.test(text)) fail(`states: job/${st.id} does not show the count of parts the model improved`);
    }
    if (checked === 0) fail('states: no finished job state to check');
  }
}

function checkNotBuilt(ids) {
  const byId = new Map(config().not_built.map((n) => [n.id, n]));
  const drawn = new Set(manifest().states.map((s) => s.screen));
  for (const id of ids) {
    if (!byId.has(id)) fail(`states: ${id} is neither drawn nor listed as not built`);
    if (drawn.has(id)) fail(`states: ${id} is listed as not built but also drawn`);
  }
  for (const p of walk(root, PROTO, (f) => f.endsWith('.html'))) {
    if (/href="(?:[^"]*\/)?admin(?:\/|\.html)/i.test(read(p))) fail(`states: ${path.posix.basename(p)} links to the administrator application`);
  }
}

function checkStates(list) {
  const i = inv();
  const which = new Set(list);
  const known = new Set(['job', 'new-translation', 'result', 'settings', 'admin-sign-in', 'admin-overview']);
  for (const w of which) if (!known.has(w)) fail(`states: unknown group ${w}`);
  if (which.has('job')) checkJob(i);
  checkNewTranslationAndResult(i, which);
  const unbuilt = ['settings', 'admin-sign-in', 'admin-overview'].filter((w) => which.has(w));
  if (unbuilt.length) checkNotBuilt(unbuilt);
  notes.push(`states: checked ${[...which].join(', ')}`);
}

// ------------------------------------------------------------------------------------------------ --messages

const GENERIC = /^(something went wrong|an error occurred|an error has occurred|an unexpected error( occurred| has occurred)?|error|unknown error|an unknown error occurred|try again( later)?|request failed|failed|operation failed|oops[^.]*)\.?( please try again( later)?\.?)?$/i;

function checkMessages() {
  // The catalogue as it is generated now: a code added or removed by any ticket changes what this asks of the pages.
  const table = json('docs/design/messages.json').codes;
  const html = read(`${PROTO}/errors--all-codes.html`);
  const parts = html.split('data-error-code="').slice(1);
  const shown = new Map();
  for (const part of parts) shown.set(part.slice(0, part.indexOf('"')), pageText(part.slice(part.indexOf('>') + 1)));
  const pairs = new Map();
  for (const [code, entry] of Object.entries(table)) {
    const text = shown.get(code);
    if (text === undefined) fail(`messages: ${code} is in docs/design/messages.json and the errors page does not show it`);
    else {
      // The segment of a code runs to the end of the page: the next code's block follows, so look at the head of it.
      const head = text.slice(0, collapse(entry.message).length + collapse(entry.next_step).length + code.length + 400);
      if (!head.includes(collapse(entry.message))) fail(`messages: ${code} is shown with other wording than docs/design/messages.json`);
      if (!head.includes(collapse(entry.next_step))) fail(`messages: ${code} is shown without its next step`);
      if (!head.includes(code)) fail(`messages: ${code} is shown without its code`);
    }
    if (GENERIC.test(entry.message.trim()) || entry.message.trim().length < 15) fail(`messages: ${code} has a generic message`);
    if (!entry.next_step.trim() || entry.next_step === entry.message) fail(`messages: ${code} has no next step of its own`);
    const pair = `${entry.message}\n${entry.next_step}`;
    if (pairs.has(pair)) fail(`messages: ${code} and ${pairs.get(pair)} have the same message and next step`);
    pairs.set(pair, code);
  }
  for (const code of shown.keys()) if (!(code in table)) fail(`messages: the errors page shows ${code}, which docs/design/messages.json does not have`);
  // Every code of a domain a screen can show has a state on that screen (the domains are named in screens.config.json).
  const states = allStates(inv());
  for (const [screenId, domains] of Object.entries(config().code_screens ?? {})) {
    const shownHere = new Set(states.filter((st) => st.screen.id === screenId).flatMap((st) => st.codes ?? []));
    for (const [code, entry] of Object.entries(table)) {
      const domain = path.posix.basename(entry.source ?? '').replace('.messages.json', '');
      if (domains.includes(domain) && !shownHere.has(code)) fail(`messages: ${code} (${domain}) can be shown by the ${screenId} screen and no state of it shows it`);
    }
  }
  // Every alert on every page that carries a code of the catalogue shows that code's wording.
  let inPlace = 0;
  for (const st of allStates(inv())) {
    const page = pageOf(st);
    if (page === null || st.screen.id === 'errors') continue;
    const text = pageText(page);
    for (const code of st.codes ?? []) {
      const entry = table[code];
      if (!entry) continue;
      inPlace += 1;
      if (!text.includes(collapse(entry.message))) fail(`messages: ${st.screen.id}/${st.id} shows ${code} with other wording than docs/design/messages.json`);
      if (!text.includes(collapse(entry.next_step))) fail(`messages: ${st.screen.id}/${st.id} shows ${code} without its next step`);
    }
  }
  notes.push(`messages: ${Object.keys(table).length} codes of the generated catalogue shown, ${inPlace} in-place alerts match`);
}

// ------------------------------------------------------------------------------------------------ --product

function routesOfProduct() {
  return walk(root, 'apps/web/app', (f) => /\/page\.(tsx|jsx|ts|js)$/.test(f))
    .map((f) => {
      const p = f.slice('apps/web/app'.length).replace(/\/page\.\w+$/, '').replace('[locale]', 'en').replace(/\[(\w+)\]/g, '{$1}');
      return p === '' ? '/en' : p;
    })
    .sort();
}

/** The sentences a person can read in a source file: JSX text and string or template literals, not class lists. */
export function literalsOf(source) {
  const src = stripComments(source)
    .split('\n')
    .filter((l) => !/^\s*(import|export)\b.*\bfrom\b/.test(l))
    .join('\n');
  const out = new Set();
  const add = (raw) => {
    const t = collapse(raw);
    if (t.length < 8 || !/[A-Za-z]{3}/.test(t) || !t.includes(' ')) return;
    if (/^[a-z0-9\s:\-/[\]()_.%#!]+$/.test(t) && t.split(' ').some((w) => /[-:/[]/.test(w))) return;
    if (/^(use client|https?:|\/|@)/.test(t)) return;
    out.add(t);
  };
  // JSX text: sentences between tags, never code that happens to sit between a `>` and a `<`.
  for (const m of src.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)) if (!/[;(){}=]|&&|\|\|/.test(m[1])) add(m[1]);
  for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) add(m[1].replace(/\\'/g, "'"));
  for (const m of src.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) add(m[1]);
  for (const m of src.matchAll(/`((?:[^`\\]|\\.)*)`/g)) for (const part of m[1].split(/\$\{[^}]*\}/)) add(part);
  return [...out];
}

function checkProduct() {
  const c = config();
  const m = manifest();
  const i = inv();
  // 1. The pages are what the application rendered: its files have not changed since.
  const hash = productHash(root);
  if (m.source_hash !== hash) fail(`product: apps/web changed since the pages were rendered (hash ${hash}, pages ${m.source_hash}); run PROTOTYPE_WRITE=1 npx vitest run src/test/prototype in apps/web, then node docs/design/prototype/build.mjs, and read the diff`);
  // 2. The routes of the application and the screens of the inventory are the same set.
  const built = routesOfProduct();
  const listed = c.built.map((s) => s.route).filter((r) => r.startsWith('/')).sort();
  for (const r of built) if (!listed.includes(r)) fail(`product: the application has the route ${r}, which the inventory does not list`);
  for (const r of listed) if (!built.includes(r)) fail(`product: the inventory lists the route ${r}, which the application does not have`);
  // 3. Every sentence of a screen's source is on a page of that screen: a state that shows it must exist.
  // A file that two screens list (the credentials form) is read against the pages of both.
  const textOfFile = (file) =>
    allStates(i)
      .filter((st) => c.built.some((s) => s.id === st.screen.id && s.source.includes(file)))
      .map((st) => pageOf(st))
      .filter(Boolean)
      .map(pageText)
      .join(' ');
  const everything = allStates(i).map((st) => pageOf(st)).filter(Boolean).map(pageText).join(' ');
  const excluded = new Set((c.literal_exclusions ?? []).map((e) => `${e.file}\n${collapse(e.text)}`));
  let sentences = 0;
  const check = (file, pool, where) => {
    if (!exists(file)) return fail(`product: ${where} names the source file ${file}, which the application does not have`);
    for (const lit of literalsOf(read(file))) {
      sentences += 1;
      if (excluded.has(`${file}\n${lit}`)) continue;
      if (!pool.includes(lit)) fail(`product: "${lit}" of ${file} is shown on no page of ${where}: the prototype lacks the state that shows it`);
    }
  };
  for (const s of c.built) for (const f of s.source) check(f, textOfFile(f), `the screens that list it (${s.id})`);
  for (const f of c.shared_sources ?? []) check(f, everything, 'any screen');
  // 4. A code a state shows is in the generated catalogue or is the application's own.
  const table = json('docs/design/messages.json').codes;
  const productText = productFiles(root).map((f) => read(f)).join(' ');
  const codes = new Set();
  for (const st of allStates(i))
    for (const code of st.codes ?? []) {
      codes.add(code);
      const byStatus = /^http_\d{3}$/.test(code) && productText.includes('`http_${');
      const fallback = (c.fallback_states ?? []).includes(`${st.screen.id}/${st.id}`);
      if (!(code in table) && !byStatus && !fallback && !productText.includes(`'${code}'`) && !productText.includes(`"${code}"`))
        fail(`product: ${st.screen.id}/${st.id} shows the code ${code}, which neither docs/design/messages.json nor the application has`);
    }
  notes.push(`product: ${built.length} routes, ${sentences} sentences of the source found on pages, ${codes.size} codes shown`);
}

// ------------------------------------------------------------------------------------------------ --tokens

const NAMED = 'white|black|red|green|blue|yellow|orange|purple|pink|grey|gray|silver|gold|navy|teal|cyan|magenta|brown|maroon|lime|olive|aqua|fuchsia|coral|crimson|indigo|violet';
const RAW_COLOUR = new RegExp(`#[0-9a-fA-F]{3,8}\\b|\\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\\(|(?:color|background(?:-color)?|border(?:-[a-z]+)*|fill|stroke|outline(?:-color)?|box-shadow)\\s*:[^;{}]*\\b(?:${NAMED})\\b`, 'i');

function checkTokens() {
  // app.css is the application's own stylesheet: its colours are the declarations of the token variables, nothing else.
  const css = read(`${PROTO}/app.css`);
  // The conditions of @supports name colour functions to test for them; they paint nothing.
  // A utility with an opacity (`bg-header/80`) is compiled with the token's value written into it: that value is the
  // token's, so a colour that equals a declared token value is allowed and any other one is not. `initial-value` of an
  // @property rule is the framework's own default.
  const tokenValues = [...new Set([...css.matchAll(/--color-[a-z0-9-]+\s*:\s*([^;}]+);/g)].map((m) => m[1].trim()))];
  let body = css.replace(/@supports[^{]*/g, '@supports ').replace(/(^|[;{\s])--[a-z0-9-]+\s*:[^;}]*;?/g, '$1').replace(/initial-value\s*:[^;}]*;?/g, '');
  for (const v of tokenValues) body = body.split(v).join('var(--token)');
  const raw = RAW_COLOUR.exec(body);
  if (raw) fail(`tokens: app.css holds a raw colour value outside a token declaration (${raw[0]})`);
  const index = read(`${PROTO}/index.css`);
  if (RAW_COLOUR.test(index)) fail('tokens: index.css holds a raw colour value');
  const defined = new Set([...css.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));
  for (const m of index.matchAll(/var\((--[a-z0-9-]+)\)/g)) if (!defined.has(m[1])) fail(`tokens: index.css uses ${m[1]}, which is not a token`);
  let content = 0;
  for (const p of walk(root, PROTO, (f) => f.endsWith('.html'))) {
    const html = read(p);
    const name = path.posix.basename(p);
    if (/style="[^"]*"/.test(html.replace(/style="width:\s*\d+%;?"/g, '')) || /#[0-9a-fA-F]{3,8}\b/.test(html.replace(/&#\d+;|&#x[0-9a-f]+;/gi, ''))) fail(`tokens: ${name} holds an inline style or a raw colour value`);
    const text = pageText(html);
    if (name !== 'index.html' && /\.(?:md|pdf)\b|stayed in the source language|Parts of the text that stayed/.test(text)) {
      content += 1;
      if (!/[\u0400-\u04FF]/.test(text)) fail(`tokens: ${name} shows document content with no Ukrainian sample text`);
    }
  }
  notes.push(`tokens: no raw colour value; ${content} pages with document content have Ukrainian sample text`);
}

// ------------------------------------------------------------------------------------------------

try {
  const all = flag('--all');
  let asked = 0;
  const run = (on, fn) => {
    if (on) {
      asked += 1;
      fn();
    }
  };
  run(all || flag('--inventory'), checkInventory);
  run(all || flag('--links'), () => checkLinks(value('--prototype') ?? 'DT-004'));
  run(all || flag('--states'), () => checkStates(all ? ['job', 'new-translation', 'result', 'settings', 'admin-sign-in', 'admin-overview'] : (value('--states') ?? '').split(',').filter(Boolean)));
  run(all || flag('--messages'), checkMessages);
  run(all || flag('--product'), checkProduct);
  run(all || flag('--tokens'), checkTokens);
  if (asked === 0) {
    console.error('Nothing to check: pass --inventory, --links, --states <list>, --messages, --product, --tokens or --all');
    process.exit(2);
  }
  for (const n of notes) console.log(n);
  for (const p of problems) console.error(`FAIL ${p}`);
  console.log(problems.length ? `${problems.length} findings` : 'ok');
  process.exitCode = problems.length ? 1 : 0;
} catch (error) {
  console.error(`cannot run: ${error?.message ?? error}`);
  process.exitCode = 2;
}
