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
// Nothing here calls the OpenAI API. Whether the improvement stage ran is read from the ledger and printed; with
// --expect the command fails when the observation differs.
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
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
    rows.push({ name: item.name, state, latencyMs: Math.round(performance.now() - started), hypothesis, reference: item.reference, jobId: null, ledger: null });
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
  while (!TERMINAL.has(state)) {
    if (performance.now() > deadline) return { id, state: 'timed_out', latencyMs: Math.round(performance.now() - started), hypothesis: '' };
    await new Promise((r) => setTimeout(r, Number(args['poll-ms'] ?? 250)));
    const polled = await fetch(new URL(`/jobs/${id}`, apiUrl), { headers: { cookie } });
    if (polled.status !== 200) throw new Error(`status answered ${polled.status}`);
    state = (await polled.json()).state;
  }
  const latencyMs = Math.round(performance.now() - started);
  if (state !== 'succeeded') return { id, state, latencyMs, hypothesis: '' };
  const output = await fetch(new URL(`/jobs/${id}/output`, apiUrl), { headers: { cookie } });
  if (output.status !== 200) throw new Error(`output answered ${output.status}`);
  return { id, state, latencyMs, hypothesis: await output.text() };
}

// The ledger SQL is the one in packages/ledger/src/reader.ts (readJobLedger), per stage, over the settled and
// reserved rows of one job. It is repeated here because this command has no Prisma client; the numbers are the
// ledger's own stored costs, nothing is priced here.
function ledgerSql(jobId) {
  if (!/^[0-9a-f-]{36}$/.test(jobId)) throw new Error('job id is not a uuid');
  return `
    SELECT r.stage,
      COUNT(*), COALESCE(SUM(s.tokens_in), 0), COALESCE(SUM(s.tokens_out), 0), COALESCE(SUM(s.cost_micros), 0),
      COUNT(*) FILTER (WHERE s.event = 'settled' AND s.cost_micros IS NULL),
      COUNT(*) FILTER (WHERE s.id IS NULL),
      COALESCE(SUM(r.estimated_cost_micros) FILTER (WHERE s.id IS NULL), 0)
    FROM ledger_events AS r
    LEFT JOIN ledger_events AS s ON s.job_id = r.job_id AND s.subject_id = r.subject_id AND s.turn_index = r.turn_index
      AND s.stage = r.stage AND s.attempt = r.attempt AND s.event = 'settled'
    WHERE r.job_id = '${jobId}'::uuid AND r.event = 'reserved'
    GROUP BY r.stage ORDER BY r.stage`;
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
    const result = await translateThroughApi(args['api-url'], cookie, item, args);
    rows.push({
      name: item.name,
      state: result.state,
      latencyMs: result.latencyMs,
      hypothesis: result.hypothesis,
      reference: item.reference,
      jobId: result.id,
      ledger: await readLedger(args, result.id),
    });
  }
  return {
    rows,
    meta: {
      path: 'through the stack public API (POST /jobs, poll GET /jobs/:id, GET /jobs/:id/output)',
      latencyDefinition: `client clock from the upload request to the first poll that shows a terminal state (poll every ${args['poll-ms'] ?? 250} ms, so up to that much is added)`,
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
  if (args.expect === 'engine' && ran) {
    console.error('expected engine only, but the ledger shows improve-stage calls');
    process.exit(3);
  }
  if (args.expect === 'improved' && !ran) {
    console.error(`expected the improvement stage, observed: ${summary.improvement_stage}`);
    process.exit(3);
  }
  if (summary.failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
