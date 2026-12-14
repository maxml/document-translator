#!/usr/bin/env node
// The product acceptance run: one command, against a running stack, over a corpus of a Markdown file and a multi-page
// PDF. Each file goes through the public API only (register, sign in, POST /jobs, poll GET /jobs/:id, download
// GET /jobs/:id/output) and the download is checked: the Markdown keeps its structure and its prose is translated; the
// PDF is valid, has the source's page count and translated text (read with `pdftotext`). It prints a pass or fail table.
//
//   node tools/acceptance/run.mjs [--api http://127.0.0.1:4000] [--timeout-s 900] [--target uk]
//
// Exit codes: 0 every document passed; 1 a document failed; 2 usage, or the stack or `pdftotext` is not available.
// No model is called by this command: the stack translates with its own engine, and an unset OpenAI key is fine.
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkMarkdown, checkPdf, formatTable } from './checks.mjs';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const CORPUS = [
  { name: 'guide.md', path: join(here, 'corpus', 'guide.md'), type: 'text/markdown' },
  { name: 'short.pdf', path: join(here, '..', 'probes', 'pdf-engine', 'fixtures', 'short.pdf'), type: 'application/pdf' },
];
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'expired']);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`usage: unexpected argument ${argv[i]}`);
    out[argv[i].slice(2)] = argv[(i += 1)];
  }
  return out;
}

async function signIn(api) {
  const email = `acceptance-${randomBytes(6).toString('hex')}@example.com`;
  const credentials = JSON.stringify({ email, password: randomBytes(18).toString('base64url') });
  const headers = { 'content-type': 'application/json' };
  const registered = await fetch(new URL('/auth/register', api), { method: 'POST', headers, body: credentials, signal: AbortSignal.timeout(60000) });
  if (registered.status !== 201) throw new Error(`register answered ${registered.status}: ${await registered.text()}`);
  const session = await fetch(new URL('/auth/session', api), { method: 'POST', headers, body: credentials, signal: AbortSignal.timeout(60000) });
  if (session.status !== 200) throw new Error(`sign-in answered ${session.status}: ${await session.text()}`);
  return session.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

/** Uploads, waits for the job to end and downloads the result; returns the bytes or throws with what went wrong. */
async function translate(api, cookie, item, bytes, target, deadline) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: item.type }), item.name);
  const url = new URL('/jobs', api);
  url.searchParams.set('targetLanguage', target);
  url.searchParams.set('sourceLanguage', 'en');
  const created = await fetch(url, { method: 'POST', headers: { cookie, 'idempotency-key': randomUUID() }, body: form, signal: AbortSignal.timeout(120000) });
  if (created.status !== 202) throw new Error(`upload answered ${created.status}: ${await created.text()}`);
  const { id } = await created.json();
  for (;;) {
    if (Date.now() > deadline) throw new Error(`job ${id} not finished in time`);
    const polled = await fetch(new URL(`/jobs/${id}`, api), { headers: { cookie }, signal: AbortSignal.timeout(30000) });
    if (polled.status !== 200) throw new Error(`status of ${id} answered ${polled.status}`);
    const body = await polled.json();
    if (TERMINAL.has(body.state)) {
      if (body.state !== 'succeeded') throw new Error(`job ${id} ended ${body.state} ${String(body.error_code)}`);
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const output = await fetch(new URL(`/jobs/${id}/output`, api), { headers: { cookie }, signal: AbortSignal.timeout(120000) });
  if (output.status !== 200) throw new Error(`download of ${id} answered ${output.status}`);
  return Buffer.from(await output.arrayBuffer());
}

/** Text and page count of a PDF by `pdftotext` (one form feed ends each page). */
async function readPdf(dir, name, bytes) {
  const file = join(dir, name);
  await writeFile(file, bytes);
  const { stdout } = await run('pdftotext', ['-layout', file, '-'], { maxBuffer: 64 * 1024 * 1024 });
  return { pages: (stdout.match(/\f/g) ?? []).length, text: stdout };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const api = args.api ?? 'http://127.0.0.1:4000';
  const target = args.target ?? 'uk';
  const deadline = Date.now() + Number(args['timeout-s'] ?? 900) * 1000;
  const dir = await mkdtemp(join(tmpdir(), 'acceptance-'));
  const rows = [];
  try {
    await run('pdftotext', ['-v']).catch((error) => {
      if (error.code === 'ENOENT') throw new Error('pdftotext is not installed (the poppler-utils package)');
    });
    const cookie = await signIn(api);
    for (const item of CORPUS) {
      const started = Date.now();
      const source = await readFile(item.path);
      let problems;
      try {
        const result = await translate(api, cookie, item, source, target, deadline);
        if (item.type === 'application/pdf') {
          const before = await readPdf(dir, `source-${item.name}`, source);
          const after = await readPdf(dir, `result-${item.name}`, result);
          problems = checkPdf({ bytes: result, sourcePages: before.pages, sourceText: before.text, resultPages: after.pages, resultText: after.text });
        } else problems = checkMarkdown(source.toString('utf8'), result.toString('utf8'));
      } catch (error) {
        problems = [error.message];
      }
      rows.push({ name: item.name, problems, seconds: Math.round((Date.now() - started) / 1000) });
    }
  } catch (error) {
    console.error(`acceptance could not run: ${error.message}`);
    process.exitCode = 2;
    return;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  console.log(formatTable(rows));
  process.exitCode = rows.every((r) => r.problems.length === 0) ? 0 : 1;
}

await main();
