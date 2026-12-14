// Checks of the screen prototype against its inventory and against the application it describes (apps/web).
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
// `--root <dir>` checks another tree with the same layout (the spec uses a temporary copy). Exit 0: every check
// that was asked for passed; 1: a finding (each is printed); 2: the check could not run.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { outputs, readmeTable, tokensCss } from './build.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROTO = 'docs/design/prototype';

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
const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const pageText = (html) => collapse(unescape(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ')));

function walk(rel, keep) {
  const out = [];
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return out;
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue;
    const child = path.posix.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...walk(child, keep));
    else if (keep(child)) out.push(child);
  }
  return out;
}
const isTest = (f) => /\.(test|spec)\.tsx?$/.test(f) || f.includes('/test/') || f.includes('/e2e/');
const productFiles = () =>
  ['apps/web/src', 'apps/web/app', 'apps/web/lib'].flatMap((d) => walk(d, (f) => /\.(ts|tsx)$/.test(f) && !isTest(f) && !f.endsWith('.d.ts')));
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

const inv = () => json('docs/design/screens.json');
const allStates = (i) => i.screens.flatMap((s) => s.states.map((st) => ({ screen: s, ...st })));
const pageOf = (st) => (exists(`${PROTO}/${st.page}`) ? read(`${PROTO}/${st.page}`) : null);

// ------------------------------------------------------------------------------------------------ --inventory

function checkInventory() {
  const i = inv();
  const builders = new Map();
  const count = (builder, kind) => {
    const entry = builders.get(builder) ?? { screens: new Set(), states: 0 };
    builders.set(builder, entry);
    return entry;
  };
  const validBuilder = (entry, label) => {
    if (entry.built_by === 'api-only') {
      if (typeof entry.route !== 'string' || entry.route === '') fail(`inventory: ${label} is api-only and names no route`);
      return true;
    }
    if (typeof entry.built_by !== 'string' || !/^DT-\d{3}$/.test(entry.built_by)) {
      fail(`inventory: ${label} has built_by ${JSON.stringify(entry.built_by)}, which is neither a ticket id nor api-only with a route`);
      return false;
    }
    return true;
  };
  for (const s of i.screens) {
    if (!s.states?.length) fail(`inventory: screen ${s.id} lists no state`);
    for (const st of s.states ?? []) {
      const label = `${s.id}/${st.id}`;
      if (!st.data) fail(`inventory: ${label} says nothing about the data it shows`);
      if (!('prototype' in st)) fail(`inventory: ${label} has no prototype field`);
      if (validBuilder(st, label)) {
        const e = count(st.built_by);
        e.screens.add(s.id);
        e.states += 1;
      }
    }
  }
  for (const a of i.api_only ?? []) {
    if (validBuilder(a, `api-only ${a.id}`)) count('api-only').states += 1;
  }
  for (const n of i.not_built ?? []) validBuilder(n, `not built ${n.id}`);
  for (const [builder, e] of [...builders].sort()) notes.push(`inventory: ${builder}: ${e.screens.size} screens, ${e.states} states`);
  const readme = read('docs/design/README.md');
  if (!readme.includes(readmeTable(i))) fail('inventory: docs/design/README.md does not present the same list as screens.json (run node docs/design/prototype/build.mjs)');
}

// ------------------------------------------------------------------------------------------------ --links

function checkLinks(ticket) {
  const i = inv();
  const pages = new Set(walk(PROTO, (f) => f.endsWith('.html')).map((f) => path.posix.basename(f)));
  for (const st of allStates(i)) {
    if (st.prototype === ticket && !pages.has(st.page)) fail(`links: ${st.screen.id}/${st.id} names ${ticket} in prototype but ${st.page} does not exist`);
  }
  const listed = new Set(['index.html', 'messages.html', ...allStates(i).map((st) => st.page)]);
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
  notes.push(`links: ${pages.size} pages, ${links} links followed`);
  // The pages, the inventory and the table are what the build writes.
  for (const [rel, content] of outputs(root)) {
    if (!exists(rel) || read(rel) !== content) fail(`links: ${rel} is not what build.mjs writes (run node docs/design/prototype/build.mjs)`);
  }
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
  // A job in flight shows its label on its own page; a finished one is an alert, and its label is the one the list of
  // recent translations shows for it.
  const recentPage = stateHtml(i, 'translate', 'recent-jobs');
  const recentText = recentPage === null ? '' : pageText(recentPage);
  for (const [state, id] of Object.entries(STATE_OF_LABEL)) {
    const html = stateHtml(i, 'job', id);
    if (html === null) continue;
    const inFlight = ['received', 'checking', 'queued', 'running'].includes(state);
    if (!labels[state]) fail(`states: the application has no label for job state ${state}`);
    else if (!(inFlight ? pageText(html) : recentText).includes(labels[state])) fail(`states: the application's label "${labels[state]}" of the job state ${state} is not shown by ${inFlight ? `job/${id}` : 'translate/recent-jobs'}`);
  }
  for (const state of Object.keys(labels)) if (!(state in STATE_OF_LABEL)) fail(`states: the application has job state "${state}" that the prototype does not show`);
  for (const id of ['loading', 'running-percent', 'running-unknown-total', 'reconnecting', 'succeeded-kept', 'nothing-translated', 'cancelled', 'not-found']) stateHtml(i, 'job', id);
  const percent = stateHtml(i, 'job', 'running-percent');
  if (percent && !/data-progress="\d+"/.test(percent)) fail('states: job/running-percent shows no percent');
  const unknown = stateHtml(i, 'job', 'running-unknown-total');
  if (unknown && !/data-progress="unknown"/.test(unknown)) fail('states: job/running-unknown-total shows a percent for a total that is not final');
  const re = stateHtml(i, 'job', 'reconnecting');
  if (re && !/data-code="connection_lost"/.test(re)) fail('states: job/reconnecting does not show the connection_lost alert');
  const failed = stateHtml(i, 'job', 'failed');
  if (failed && !/data-severity="error"[^>]*data-code="[a-z_]+"/.test(failed)) fail('states: job/failed shows no error code');
  const kept = stateHtml(i, 'job', 'succeeded-kept');
  if (kept && !kept.includes('data-kept')) fail('states: job/succeeded-kept lists no kept parts');
}

function checkNewTranslationAndResult(i, which) {
  if (which.has('new-translation')) {
    const html = stateHtml(i, 'translate', 'empty');
    if (html) {
      const form = /<form[^>]*data-form="new-translation"[\s\S]*?<\/form>/.exec(html)?.[0] ?? '';
      const a = form.indexOf('name="sourceLanguage"');
      const b = form.indexOf('name="targetLanguage"');
      if (a === -1 || b === -1) fail('states: the new translation form lacks the source or the target language field');
      else if (a > b) fail('states: the target language field is before the source language field');
      if (!form.includes('data-drop')) fail('states: the new translation form has no file field');
    }
    const css = read(`${PROTO}/prototype.css`);
    if (/row-reverse|column-reverse|\border\s*:/.test(css)) fail('states: prototype.css reverses or reorders a row');
    for (const st of allStates(i).filter((s) => s.screen.id === 'translate')) {
      const page = pageOf(st);
      if (page === null) continue;
      const outsideAlerts = page.replace(/<div class="alert[\s\S]*?<\/code><\/div>|<div class="alert[\s\S]*?<\/div><\/div>/g, ' ');
      if (/data-limit|class="[^"]*limit/.test(page)) fail(`states: translate/${st.id} has a limit card`);
      if (/\blimits?\b/i.test(pageText(outsideAlerts))) fail(`states: translate/${st.id} shows a limit outside an error message`);
    }
  }
  if (which.has('result')) {
    let checked = 0;
    for (const st of allStates(i).filter((s) => s.screen.id === 'job' && s.id.startsWith('succeeded'))) {
      const page = pageOf(st);
      if (page === null) continue;
      checked += 1;
      const row = /<td>Source language<\/td><td>([^<]*)<\/td>/.exec(page)?.[1];
      if (!row || !/\((chosen by you|detected automatically|origin not reported)\)$/.test(unescape(row)))
        fail(`states: job/${st.id} does not show the language used and whether it was chosen or detected`);
      if (!/<td>Parts of the text improved by the model<\/td><td>\d+<\/td>/.test(page)) fail(`states: job/${st.id} does not show the count of parts the model improved`);
    }
    if (checked === 0) fail('states: no finished job state to check');
  }
}

function checkNotBuilt(i, ids) {
  const byId = new Map((i.not_built ?? []).map((n) => [n.id, n]));
  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry) fail(`states: ${id} is neither drawn nor listed as not built`);
    else if (!/^DT-\d{3}$/.test(entry.built_by)) fail(`states: ${id} is not built and no ticket builds it`);
    if (allStates(i).some((st) => st.screen.id === id)) fail(`states: ${id} is listed as not built but also drawn`);
  }
  for (const p of walk(PROTO, (f) => f.endsWith('.html'))) {
    if (/href="[^"]*admin/i.test(read(p))) fail(`states: ${path.posix.basename(p)} links to the administrator application`);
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
  if (unbuilt.length) checkNotBuilt(i, unbuilt);
  notes.push(`states: checked ${[...which].join(', ')}`);
}

// ------------------------------------------------------------------------------------------------ --messages

const GENERIC = /^(something went wrong|an error occurred|an error has occurred|error|unknown error|an unknown error occurred|try again( later)?|request failed|failed|oops[^.]*)\.?$/i;

function checkMessages() {
  // Reads the committed copy and the pages; never docs/design/messages.json.
  const snapshot = json(`${PROTO}/messages.snapshot.json`).codes;
  const html = read(`${PROTO}/messages.html`);
  const cards = new Map();
  for (const m of html.matchAll(/<article class="card" data-code="([^"]+)">[\s\S]*?<p class="msg" data-message>([\s\S]*?)<\/p><p class="next muted" data-next-step>([\s\S]*?)<\/p><\/article>/g))
    cards.set(m[1], { message: unescape(m[2]), next_step: unescape(m[3]) });
  for (const [code, entry] of Object.entries(snapshot)) {
    const card = cards.get(code);
    if (!card) fail(`messages: ${code} is in the committed copy and no page shows it`);
    else {
      if (card.message !== entry.message) fail(`messages: ${code} is shown with other wording than the committed copy`);
      if (card.next_step !== entry.next_step) fail(`messages: ${code} is shown with another next step than the committed copy`);
    }
    if (GENERIC.test(entry.message.trim())) fail(`messages: ${code} has a generic message`);
    if (!entry.next_step.trim() || entry.next_step === entry.message) fail(`messages: ${code} has no next step of its own`);
  }
  for (const code of cards.keys()) if (!(code in snapshot)) fail(`messages: the page shows ${code}, which is not in the committed copy`);
  // The pages that show a core error in place use the same wording.
  let inPlace = 0;
  const i = inv();
  for (const st of allStates(i)) {
    const page = pageOf(st);
    if (page === null) continue;
    for (const m of page.matchAll(/data-code="([^"]+)"><div class="alert-title">([^<]*)<\/div>(?:<div class="alert-body">([^<]*)<\/div>)?/g)) {
      const entry = snapshot[m[1]];
      if (!entry) continue;
      inPlace += 1;
      if (unescape(m[2]) !== entry.message) fail(`messages: ${st.screen.id}/${st.id} shows ${m[1]} with other wording than the committed copy`);
      if (!unescape(m[3] ?? '').startsWith(entry.next_step)) fail(`messages: ${st.screen.id}/${st.id} shows ${m[1]} without its next step`);
    }
  }
  notes.push(`messages: ${Object.keys(snapshot).length} entries of the committed copy shown, ${inPlace} in-place alerts match`);
}

// ------------------------------------------------------------------------------------------------ --product

function routesOfProduct() {
  return walk('apps/web/app', (f) => /\/page\.tsx$/.test(f))
    .map((f) => {
      const p = f.slice('apps/web/app'.length, -'/page.tsx'.length).replace('[locale]', 'en').replace(/\[(\w+)\]/g, '{$1}');
      return p === '' ? '/en' : p;
    })
    .sort();
}

// The literal title and code of each <Alert ...> element of the application.
function alertsOfProduct(files) {
  const out = [];
  for (const f of files) {
    const src = read(f);
    for (const start of src.matchAll(/<Alert\b/g)) {
      let depth = 0;
      let end = start.index + 6;
      for (; end < src.length; end += 1) {
        const c = src[end];
        if (c === '{') depth += 1;
        else if (c === '}') depth -= 1;
        else if (c === '>' && depth === 0) break;
      }
      const tag = src.slice(start.index, end);
      out.push({ file: f, title: /\btitle="([^"]*)"/.exec(tag)?.[1], code: /\bcode="([^"]*)"/.exec(tag)?.[1] });
    }
  }
  return out;
}

function checkProduct() {
  const i = inv();
  const files = productFiles();
  const corpus = new Map(files.map((f) => [f, collapse(read(f))]));
  // 1. The routes of the application and the screens of the inventory are the same set.
  const built = routesOfProduct();
  const listed = i.screens.map((s) => s.route).filter((r) => r.startsWith('/')).sort();
  for (const r of built) if (!listed.includes(r)) fail(`product: the application has the route ${r}, which the inventory does not list`);
  for (const r of listed) if (!built.includes(r)) fail(`product: the inventory lists the route ${r}, which the application does not have`);
  // 2. The texts of each state are in the application's files of that screen and on the page.
  const anchorSet = new Set();
  const codeSet = new Set();
  let anchors = 0;
  for (const s of i.screens) {
    for (const f of s.source) if (!corpus.has(f)) fail(`product: ${s.id} names the source file ${f}, which the application does not have`);
    const screenText = s.source.map((f) => corpus.get(f) ?? '').join(' ');
    for (const st of s.states) {
      for (const code of st.codes ?? []) codeSet.add(code);
      const page = pageOf(st);
      const text = page === null ? '' : pageText(page);
      for (const a of st.anchors) {
        anchors += 1;
        anchorSet.add(a);
        if (!screenText.includes(collapse(a))) fail(`product: "${a}" of ${s.id}/${st.id} is not in the source of the screen`);
        if (!text.includes(collapse(a))) fail(`product: "${a}" of ${s.id}/${st.id} is not on its page`);
      }
    }
  }
  // 3. Every alert the application renders is in the inventory.
  for (const a of alertsOfProduct(files)) {
    if (a.title !== undefined && !anchorSet.has(a.title)) fail(`product: ${a.file} renders an alert titled "${a.title}" that no state of the prototype shows`);
    if (a.code !== undefined && !codeSet.has(a.code)) fail(`product: ${a.file} renders an alert with the code ${a.code} that no state of the prototype shows`);
  }
  // 4. The codes a state names are in the generated table, or are the application's own.
  const table = json('docs/design/messages.json').codes;
  const snapshot = json(`${PROTO}/messages.snapshot.json`).codes;
  const productText = [...corpus.values()].join(' ');
  for (const s of i.screens)
    for (const st of s.states)
      for (const code of st.codes ?? []) {
        if (code in table) continue;
        if (code in snapshot) fail(`product: ${s.id}/${st.id} shows ${code}, which was removed from docs/design/messages.json`);
        else if (!productText.includes(`'${code}'`) && !productText.includes(`"${code}"`)) fail(`product: ${s.id}/${st.id} shows the code ${code}, which neither the message table nor the application has`);
      }
  const removed = Object.keys(snapshot).filter((c) => !(c in table));
  for (const c of removed) fail(`product: ${c} is in the committed copy of the message table and no longer in docs/design/messages.json`);
  const added = Object.keys(table).filter((c) => !(c in snapshot)).length;
  const drifted = Object.keys(snapshot).filter((c) => c in table && (table[c].message !== snapshot[c].message || table[c].next_step !== snapshot[c].next_step)).length;
  // 5. What the ticket specified and the application does not have must stay absent from it.
  const bare = files.map((f) => stripComments(read(f))).join('\n');
  for (const n of i.not_built ?? [])
    for (const s of n.absent_in_product ?? []) if (bare.includes(s)) fail(`product: the application now contains "${s}" (${n.id}, ${n.built_by}): draw it in the prototype and move it out of not_built`);
  notes.push(`product: ${built.length} routes, ${anchors} texts, ${[...codeSet].length} codes; table has ${added} codes more and ${drifted} reworded since the copy (not a failure: the copy is the prototype's wording)`);
}

// ------------------------------------------------------------------------------------------------ --tokens

const NAMED = 'white|black|red|green|blue|yellow|orange|purple|pink|grey|gray|silver|gold|navy|teal|cyan|magenta|brown|maroon|lime|olive|aqua|fuchsia|coral|crimson|indigo|violet';
const RAW_COLOUR = new RegExp(`#[0-9a-fA-F]{3,8}\\b|\\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\\(|(?:color|background(?:-color)?|border(?:-[a-z]+)*|fill|stroke|outline(?:-color)?|box-shadow)\\s*:[^;{}]*\\b(?:${NAMED})\\b`, 'i');

function checkTokens() {
  const css = read(`${PROTO}/prototype.css`);
  if (RAW_COLOUR.test(css)) fail(`tokens: prototype.css holds a raw colour value (${RAW_COLOUR.exec(css)[0]})`);
  const tokens = read(`${PROTO}/tokens.css`);
  if (tokens !== tokensCss(root)) fail('tokens: tokens.css is not generated from packages/ui/src/styles.css (run node docs/design/prototype/build.mjs)');
  const defined = new Set([...tokens.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));
  for (const m of css.matchAll(/var\((--[a-z0-9-]+)\)/g)) if (!defined.has(m[1])) fail(`tokens: prototype.css uses ${m[1]}, which is not a token`);
  const i = inv();
  let content = 0;
  for (const p of walk(PROTO, (f) => f.endsWith('.html'))) {
    const html = read(p);
    const name = path.posix.basename(p);
    for (const m of html.matchAll(/style="([^"]*)"/g)) if (!/^width: \d+%$/.test(m[1])) fail(`tokens: ${name} has the inline style "${m[1]}"; pages are styled by the tokens only`);
    if (/#[0-9a-fA-F]{3,8}\b/.test(html.replace(/&#\d+;/g, '')) || /\b(?:rgb|hsl)a?\(/i.test(html)) fail(`tokens: ${name} holds a raw colour value`);
    const flagged = / data-shows-content/.test(html);
    if (/data-kept|data-recent|class="drop-file"/.test(html) && !flagged) fail(`tokens: ${name} shows document content and is not marked as such`);
    if (flagged) {
      content += 1;
      if (!/[Ѐ-ӿ]/.test(pageText(html))) fail(`tokens: ${name} shows document content with no Ukrainian sample text`);
    }
  }
  for (const st of allStates(i)) {
    const page = pageOf(st);
    if (page !== null && (st.shows_content === true) !== / data-shows-content/.test(page)) fail(`tokens: ${st.screen.id}/${st.id} is marked differently in the inventory and on its page`);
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
