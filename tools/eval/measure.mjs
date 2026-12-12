#!/usr/bin/env node
// One command that runs the golden set through a translator and prints one quality number (chrF), the cost per
// document from the ledger, and p50 and p95 latency with the sample size.
//
//   node tools/eval/measure.mjs --target api --api-url http://localhost:4000 \
//        --ledger-container <postgres container id> --db-user <user> --db-name <database> [--expect engine|improved] [--out dir]
//   node tools/eval/measure.mjs --target engine --engine-url http://127.0.0.1:5000 [--out dir]
//   node tools/eval/measure.mjs --from <dir>        recompute the numbers from the saved raw rows, nothing else needed
//
// --target api      goes through the stack's public API: registers an account, uploads each golden document,
//                   polls the job, downloads the output, and reads the ledger for the job. It measures the product.
// --target engine   calls the translation engine alone, block by block, with no queue, no protected spans and no
//                   ledger. It measures the raw engine on a crude splitter, and cost is reported as not measured.
// Nothing here calls the OpenAI API. Whether a stage besides the engine ran is read from the ledger and printed; with
// --expect the command fails when the observation differs, and also when no ledger was read.
// Exit codes: 0 ran and every document succeeded; 1 a document failed (or the command could not run); 2 usage;
// 3 the --expect check failed or could not be made; 4 the output scores no higher than the untranslated input.
// A second run on the same stack is served from the engine memo, which is shared by all accounts: it shows jobs with
// no ledger row, and the cost per document is then withheld. Measure cost on a stack whose memo is empty.
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ledgerSql } from './ledger-sql.mjs';
import { formatSummary, summarize } from './summary.mjs';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, 'golden');
const SOURCE = 'en';
const TARGET = 'uk';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    out[a.slice(2)] = argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? true : argv[++i];
  }
  return out;
}

async function loadGolden() {
  const names = (await readdir(join(GOLDEN, SOURCE))).filter((n) => n.endsWith('.md')).sort();
  const items = [];
  for (const name of names) {
    items.push({
      name,
      source: await readFile(join(GOLDEN, SOURCE, name), 'utf8'),
      reference: await readFile(join(GOLDEN, TARGET, name), 'utf8'),
    });
  }
  return items;
}

// ---- engine alone -------------------------------------------------------------------------------------------

async function engineTranslate(engineUrl, text) {
  const response = await fetch(new URL('/translate', engineUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ q: text, source: SOURCE, target: TARGET, format: 'text' }),
  });
  if (!response.ok) throw new Error(`engine answered ${response.status}`);
  return (await response.json()).translatedText;
}

/** Crude Markdown walk: fenced code is copied, markers are kept, the text after a marker is translated line by line. */
async function translateMarkdownByLine(engineUrl, markdown) {
  const out = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line)) {
      fenced = !fenced;
      out.push(line);
      continue;
    }
    if (fenced || line.trim() === '' || /^\|?[\s:|-]+\|?$/.test(line)) {
      out.push(line);
      continue;
    }
    if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1);
      const done = [];
      for (const cell of cells) done.push(cell.trim() === '' ? cell : ` ${await engineTranslate(engineUrl, cell.trim())} `);
      out.push(`|${done.join('|')}|`);
      continue;
    }
    const m = /^(\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+))?(.*)$/.exec(line);
    out.push(`${m[1] ?? ''}${await engineTranslate(engineUrl, m[2])}`);
  }
  return out.join('\n');
}

async function measureEngine(items, args) {
  const rows = [];
  for (const item of items) {
    const started = performance.now();
    let hypothesis = '';
    let state = 'succeeded';
    try {
      hypothesis = await translateMarkdownByLine(args['engine-url'], item.source);
    } catch (error) {
      state = `failed: ${error.message}`;
    }
    rows.push({ name: item.name, state, latencyMs: Math.round(performance.now() - started), hypothesis, reference: item.reference, source: item.source, jobId: null, ledger: null });
  }
  return {
    rows,
    meta: {
      path: 'engine alone, called directly, block by block (no stack, no queue, no protected spans)',
      latencyDefinition: 'client clock from the first engine request of a document to its last answer',
    },
  };
}

// ---- through the public API ---------------------------------------------------------------------------------

function cookieOf(response) {
  return response.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

async function signIn(apiUrl) {
  const email = `measure-${randomBytes(6).toString('hex')}@example.com`;
  const password = randomBytes(18).toString('base64url');
  const json = { 'content-type': 'application/json' };
  const registered = await fetch(new URL('/auth/register', apiUrl), { method: 'POST', headers: json, body: JSON.stringify({ email, password }) });
  if (registered.status !== 201) throw new Error(`register answered ${registered.status}: ${await registered.text()}`);
  const session = await fetch(new URL('/auth/session', apiUrl), { method: 'POST', headers: json, body: JSON.stringify({ email, password }) });
  if (session.status !== 200) throw new Error(`sign-in answered ${session.status}: ${await session.text()}`);
  return cookieOf(session);
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

async function translateThroughApi(apiUrl, cookie, item, args) {
  const form = new FormData();
  form.append('file', new Blob([item.source], { type: 'text/markdown' }), item.name);
  const url = new URL('/jobs', apiUrl);
  url.searchParams.set('targetLanguage', TARGET);
  url.searchParams.set('sourceLanguage', SOURCE);
  const started = performance.now();
  const created = await fetch(url, { method: 'POST', headers: { cookie, 'idempotency-key': randomUUID() }, body: form });
  if (created.status !== 202) throw new Error(`create answered ${created.status}: ${await created.text()}`);
  const { id } = await created.json();
  const deadline = started + Number(args['timeout-s'] ?? 600) * 1000;
  let state = 'queued';
  let lowConfidenceCount;
  while (!TERMINAL.has(state)) {
    if (performance.now() > deadline) return { id, state: 'timed_out', latencyMs: Math.round(performance.now() - started), hypothesis: '' };
    await new Promise((r) => setTimeout(r, Number(args['poll-ms'] ?? 250)));
    const polled = await fetch(new URL(`/jobs/${id}`, apiUrl), { headers: { cookie } });
    if (polled.status !== 200) throw new Error(`status answered ${polled.status}`);
    const body = await polled.json();
    state = body.state;
    lowConfidenceCount = typeof body.low_confidence_count === 'number' ? body.low_confidence_count : undefined;
  }
  const latencyMs = Math.round(performance.now() - started);
  if (state !== 'succeeded') return { id, state, latencyMs, hypothesis: '', lowConfidenceCount };
  const output = await fetch(new URL(`/jobs/${id}/output`, apiUrl), { headers: { cookie } });
  if (output.status !== 200) throw new Error(`output answered ${output.status}`);
  return { id, state, latencyMs, hypothesis: await output.text(), lowConfidenceCount };
}

function ledgerConfigured(args) {
  return typeof args['ledger-container'] === 'string' || typeof args['ledger-url'] === 'string';
}

async function readLedger(args, jobId) {
  const sql = ledgerSql(jobId);
  let file = 'psql';
  let argv;
  if (typeof args['ledger-container'] === 'string') {
    argv = ['exec', args['ledger-container'], 'psql', '-X', '-At', '-F', '|', '-U', String(args['db-user'] ?? 'postgres'), '-d', String(args['db-name'] ?? 'postgres'), '-c', sql];
    file = 'docker';
  } else if (typeof args['ledger-url'] === 'string') {
    argv = ['-X', '-At', '-F', '|', args['ledger-url'], '-c', sql];
  } else {
    return null;
  }
  const { stdout } = await run(file, argv);
  const stages = stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const [stage, attempts, tokensIn, tokensOut, costMicros, unknown, possibly, possiblyMicros] = l.split('|');
      return {
        stage,
        attempts: Number(attempts),
        tokensIn: Number(tokensIn),
        tokensOut: Number(tokensOut),
        costMicros: Number(costMicros),
        unknownCostAttempts: Number(unknown),
        possiblyPaidAttempts: Number(possibly),
        possiblyPaidMicros: Number(possiblyMicros),
      };
    });
  return { stages };
}

async function measureApi(items, args) {
  const cookie = await signIn(args['api-url']);
  const rows = [];
  for (const item of items) {
    // One document that errors out is a failed row, not the end of the run: the rows already measured are kept.
    const started = performance.now();
    let result;
    try {
      result = await translateThroughApi(args['api-url'], cookie, item, args);
    } catch (error) {
      result = { id: null, state: `error: ${error.message}`, latencyMs: Math.round(performance.now() - started), hypothesis: '' };
    }
    rows.push({
      name: item.name,
      state: result.state,
      latencyMs: result.latencyMs,
      hypothesis: result.hypothesis,
      reference: item.reference,
      source: item.source,
      jobId: result.id,
      lowConfidenceCount: result.lowConfidenceCount,
      // A job that was never created has no ledger rows; the read is still "done" so the other rows stay measurable.
      ledger: result.id === null ? (ledgerConfigured(args) ? { stages: [] } : null) : await readLedger(args, result.id),
    });
  }
  return {
    rows,
    meta: {
      path: 'through the stack public API (POST /jobs, poll GET /jobs/:id, GET /jobs/:id/output), documents one after another, one account',
      latencyDefinition: `client clock from the upload request to the first poll that shows a terminal state (poll every ${args['poll-ms'] ?? 250} ms, so up to that much is added); one document at a time, so it holds no queueing under load, and a block already in the shared memo costs no engine time`,
    },
  };
}

// ---- main ---------------------------------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let rows;
  let meta;
  if (typeof args.from === 'string') {
    ({ rows, meta } = JSON.parse(await readFile(join(args.from, 'rows.json'), 'utf8')));
    // Rows saved before the copy baseline existed carry no source text; it is the golden input of the same name.
    const golden = new Map((await loadGolden()).map((g) => [g.name, g.source]));
    for (const r of rows) if (typeof r.source !== 'string' && golden.has(r.name)) r.source = golden.get(r.name);
  } else if (args.target === 'api' && typeof args['api-url'] === 'string') {
    ({ rows, meta } = await measureApi(await loadGolden(), args));
  } else if (args.target === 'engine' && typeof args['engine-url'] === 'string') {
    ({ rows, meta } = await measureEngine(await loadGolden(), args));
  } else {
    console.error('usage: measure.mjs --target api --api-url <url> [--ledger-container <id> --db-user <u> --db-name <d> | --ledger-url <postgres url>] [--expect engine|improved]');
    console.error('       measure.mjs --target engine --engine-url <url>');
    console.error('       measure.mjs --from <dir>');
    process.exit(2);
  }
  const summary = summarize(rows, meta);
  if (typeof args.out === 'string') {
    await mkdir(args.out, { recursive: true });
    await writeFile(join(args.out, 'rows.json'), `${JSON.stringify({ rows, meta }, null, 2)}\n`);
    await writeFile(join(args.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  }
  console.log(formatSummary(summary));
  const ran = summary.improvement_stage.startsWith('ran');
  const observed = summary.improvement_stage.startsWith('not measured') ? null : ran;
  if (args.expect !== undefined && args.expect !== 'engine' && args.expect !== 'improved') {
    console.error('--expect takes engine or improved');
    process.exit(2);
  }
  // An expectation that could not be checked is a failure, never a pass: "engine only" must not be green on a run
  // that read no ledger.
  if (args.expect !== undefined && observed === null) {
    console.error(`expected ${args.expect}, but the run read no ledger, so this cannot be confirmed`);
    process.exit(3);
  }
  if (args.expect === 'engine' && ran) {
    console.error(`expected engine only, but the ledger shows: ${summary.improvement_stage}`);
    process.exit(3);
  }
  if (args.expect === 'improved' && !ran) {
    console.error(`expected the improvement stage, observed: ${summary.improvement_stage}`);
    process.exit(3);
  }
  if (summary.failed > 0) process.exit(1);
  if (summary.quality.above_copy_baseline === false) {
    console.error('the translation scores no higher than the untranslated input: the output is not a translation');
    process.exit(4);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
