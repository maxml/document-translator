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
// Exit codes: 0 only when every golden document has its own non-empty, whole translation that scores above its own
// untranslated copy (no quality number is printed otherwise); 1 a document failed or is missing, a ledger read failed,
// or the command could not run; 2 usage; 3 the --expect check failed or could not be made; 4 every problem is that an
// output is not a whole translation (copied, no better than its copy, or incomplete). Each problem names its document
// on stderr.
// A second run on the same stack is served from the engine memo, which is shared by all accounts: it shows jobs with
// no ledger row, and the cost per document is then withheld. Measure cost on a stack whose memo is empty.
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ledgerSql, parseLedgerRows } from './ledger-sql.mjs';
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
  if (names.length === 0) throw new Error('the golden set is empty');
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

/** The request ran past the deadline of its document (--timeout-s). */
class DeadlineError extends Error {
  constructor() {
    super('timed out');
  }
}

/** One request, body included, that is cut off at `deadline` (a performance.now() value): nothing here waits for ever. */
async function requestBy(deadline, url, init, read) {
  const remaining = deadline - performance.now();
  if (remaining <= 0) throw new DeadlineError();
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(Math.max(1, Math.ceil(remaining))) });
    return await read(response);
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new DeadlineError();
    throw error;
  }
}

const timeoutMs = (args) => Number(args['timeout-s'] ?? 600) * 1000;

/** The engine's translation of non-blank text: a non-empty string, or an error. Never `undefined` or blank text. */
async function engineTranslate(engineUrl, text, deadline) {
  if (text.trim() === '') return text;
  const translated = await requestBy(
    deadline,
    new URL('/translate', engineUrl),
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q: text, source: SOURCE, target: TARGET, format: 'text' }) },
    async (response) => {
      if (!response.ok) throw new Error(`engine answered ${response.status}`);
      return (await response.json())?.translatedText;
    },
  );
  if (typeof translated !== 'string' || translated.trim() === '') throw new Error('engine returned no translatedText');
  return translated;
}

/** Crude Markdown walk: fenced code is copied, markers are kept, the text after a marker is translated line by line. */
async function translateMarkdownByLine(engineUrl, markdown, deadline) {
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
      for (const cell of cells) done.push(cell.trim() === '' ? cell : ` ${await engineTranslate(engineUrl, cell.trim(), deadline)} `);
      out.push(`|${done.join('|')}|`);
      continue;
    }
    const m = /^(\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+))?(.*)$/.exec(line);
    out.push(`${m[1] ?? ''}${await engineTranslate(engineUrl, m[2], deadline)}`);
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
      hypothesis = await translateMarkdownByLine(args['engine-url'], item.source, performance.now() + timeoutMs(args));
    } catch (error) {
      state = error instanceof DeadlineError ? 'timed_out' : `failed: ${error.message}`;
      hypothesis = '';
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
  const registered = await fetch(new URL('/auth/register', apiUrl), { method: 'POST', headers: json, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(60000) });
  if (registered.status !== 201) throw new Error(`register answered ${registered.status}: ${await registered.text()}`);
  const session = await fetch(new URL('/auth/session', apiUrl), { method: 'POST', headers: json, body: JSON.stringify({ email, password }), signal: AbortSignal.timeout(60000) });
  if (session.status !== 200) throw new Error(`sign-in answered ${session.status}: ${await session.text()}`);
  return cookieOf(session);
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

// `progress.id` is set as soon as the job exists, so a later failure still knows which job was created (its ledger rows
// are read, and a paid call of a failed job is not lost). Every request is cut off at the deadline of the document.
async function translateThroughApi(apiUrl, cookie, item, args, progress) {
  const form = new FormData();
  form.append('file', new Blob([item.source], { type: 'text/markdown' }), item.name);
  const url = new URL('/jobs', apiUrl);
  url.searchParams.set('targetLanguage', TARGET);
  url.searchParams.set('sourceLanguage', SOURCE);
  const started = performance.now();
  const deadline = started + timeoutMs(args);
  const timedOut = (lowConfidenceCount) => ({ id: progress.id, state: 'timed_out', latencyMs: Math.round(performance.now() - started), hypothesis: '', lowConfidenceCount });
  try {
    const { id } = await requestBy(deadline, url, { method: 'POST', headers: { cookie, 'idempotency-key': randomUUID() }, body: form }, async (created) => {
      if (created.status !== 202) {
        // An answer that refuses the job means no job exists, so there is nothing in the ledger to read.
        progress.refused = true;
        throw new Error(`create answered ${created.status}: ${await created.text()}`);
      }
      return created.json();
    });
    progress.id = id;
    let state = 'queued';
    let lowConfidenceCount;
    while (!TERMINAL.has(state)) {
      if (performance.now() > deadline) return timedOut(lowConfidenceCount);
      await new Promise((r) => setTimeout(r, Math.max(0, Math.min(Number(args['poll-ms'] ?? 250), deadline - performance.now()))));
      const body = await requestBy(deadline, new URL(`/jobs/${id}`, apiUrl), { headers: { cookie } }, async (polled) => {
        if (polled.status !== 200) throw new Error(`status answered ${polled.status}`);
        return polled.json();
      });
      state = body.state;
      lowConfidenceCount = typeof body.low_confidence_count === 'number' ? body.low_confidence_count : undefined;
    }
    const latencyMs = Math.round(performance.now() - started);
    if (state !== 'succeeded') return { id, state, latencyMs, hypothesis: '', lowConfidenceCount };
    const hypothesis = await requestBy(deadline, new URL(`/jobs/${id}/output`, apiUrl), { headers: { cookie } }, async (output) => {
      if (output.status !== 200) throw new Error(`output answered ${output.status}`);
      return output.text();
    });
    return { id, state, latencyMs, hypothesis, lowConfidenceCount };
  } catch (error) {
    if (error instanceof DeadlineError) return timedOut(undefined);
    throw error;
  }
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
  let stdout;
  try {
    ({ stdout } = await run(file, argv, { timeout: 60000 }));
  } catch (error) {
    // The command line holds the connection string, so it is not part of the message kept on the row.
    const first = String(error.stderr ?? '').split('\n')[0].slice(0, 200);
    throw new Error(`${file} failed (${error.code ?? error.signal ?? 'unknown'})${first === '' ? '' : `: ${first}`}`);
  }
  return { stages: parseLedgerRows(stdout) };
}

async function measureApi(items, args) {
  const cookie = await signIn(args['api-url']);
  const rows = [];
  for (const item of items) {
    // One document that errors out is a failed row, not the end of the run: the rows already measured are kept.
    const started = performance.now();
    const progress = { id: null, refused: false };
    let result;
    try {
      result = await translateThroughApi(args['api-url'], cookie, item, args, progress);
    } catch (error) {
      result = { id: progress.id, state: `error: ${error.message}`, latencyMs: Math.round(performance.now() - started), hypothesis: '' };
    }
    // The ledger is read for every job that was created, whatever happened to it afterwards. A read that fails is
    // recorded on this row and the run goes on: the rows measured so far are kept and saved.
    let ledger = null;
    let ledgerError;
    if (ledgerConfigured(args)) {
      if (result.id === null && progress.refused) ledger = { stages: [] };
      else if (result.id === null) ledgerError = 'ledger not read: the creation of the job was never answered, so whether it exists and what it cost is unknown';
      else {
        try {
          ledger = await readLedger(args, result.id);
        } catch (error) {
          ledgerError = `ledger read failed: ${error.message}`;
        }
      }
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
      ledger,
      ...(ledgerError === undefined ? {} : { ledgerError }),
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
  // The golden set is the only authority for the source and the reference of a document, also for saved rows.
  const items = await loadGolden();
  const golden = new Map(items.map((g) => [g.name, { source: g.source, reference: g.reference }]));
  if (typeof args.from === 'string') {
    ({ rows, meta } = JSON.parse(await readFile(join(args.from, 'rows.json'), 'utf8')));
    if (!Array.isArray(rows)) throw new Error('rows.json has no rows array');
  } else if (args.target === 'api' && typeof args['api-url'] === 'string') {
    ({ rows, meta } = await measureApi(items, args));
  } else if (args.target === 'engine' && typeof args['engine-url'] === 'string') {
    ({ rows, meta } = await measureEngine(items, args));
  } else {
    console.error('usage: measure.mjs --target api --api-url <url> [--ledger-container <id> --db-user <u> --db-name <d> | --ledger-url <postgres url>] [--expect engine|improved]');
    console.error('       measure.mjs --target engine --engine-url <url>');
    console.error('       measure.mjs --from <dir>');
    process.exit(2);
  }
  const summary = summarize(rows, { ...meta, golden });
  if (typeof args.out === 'string') {
    await mkdir(args.out, { recursive: true });
    await writeFile(join(args.out, 'rows.json'), `${JSON.stringify({ rows, meta }, null, 2)}\n`);
    await writeFile(join(args.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  }
  console.log(formatSummary(summary));
  // Every problem names its document, before any --expect gate can end the run: a failed expectation must not hide
  // which documents failed or why.
  for (const p of summary.problems) console.error(`${p.document}: ${p.reason}${p.detail === '' ? '' : ` (${p.detail})`}`);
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
  // Only a run whose problems are all about the output not being a whole translation exits 4; any other problem (a
  // failed document, a missing row, a failed ledger read) exits 1. The problems themselves were printed above.
  if (summary.problems.some((p) => p.kind !== 'quality')) process.exit(1);
  if (summary.problems.length > 0) process.exit(4);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
