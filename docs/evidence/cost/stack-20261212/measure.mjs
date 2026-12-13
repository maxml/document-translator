#!/usr/bin/env node
// Latency and cost per job on a running stack, with an empty memo before every sample.
//   node measure.mjs --api http://127.0.0.1:<api port> --pg-container <postgres container of the stack> \
//        --file short.pdf --type application/pdf --samples 20 --out measure-pdf.json
// Each sample: truncate the memo (the stack's own database, by superuser in the stack's own container), register a fresh
// account, POST /jobs, poll every 250 ms until the job is terminal, download the output, read the ledger rows of the job.
// Latency is the time from the start of the POST to the first poll that shows a terminal state. Nothing here calls OpenAI.
// This is the script that took the samples in rows.csv; only this comment was changed when it was committed.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const api = args.api;
const container = args['pg-container'];
const file = args.file;
const type = args.type ?? 'text/markdown';
const samples = Number(args.samples ?? 5);
const body = readFileSync(file);

const psql = (sql) =>
  execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'document_translator', '-At', '-F', '|', '-c', sql], { encoding: 'utf8' }).trim();

async function oneSample(n) {
  psql('truncate translation_memo, translation_memo_claim');
  const email = `lat-${Date.now()}-${n}@example.com`;
  const creds = JSON.stringify({ email, password: 'e2e-password-12345' });
  const h = { 'content-type': 'application/json' };
  await fetch(`${api}/auth/register`, { method: 'POST', headers: h, body: creds });
  const ses = await fetch(`${api}/auth/session`, { method: 'POST', headers: h, body: creds });
  const cookie = ses.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const form = new FormData();
  form.append('file', new Blob([body], { type }), basename(file));
  const t0 = performance.now();
  const post = await fetch(`${api}/jobs?targetLanguage=uk&sourceLanguage=en`, { method: 'POST', headers: { cookie, 'idempotency-key': `lat-${Date.now()}-${n}` }, body: form });
  const posted = (await post.json());
  if (post.status !== 202) throw new Error(`POST /jobs -> ${post.status} ${JSON.stringify(posted)}`);
  let status;
  for (;;) {
    status = await (await fetch(`${api}/jobs/${posted.id}`, { headers: { cookie } })).json();
    if (['succeeded', 'failed', 'cancelled', 'expired'].includes(status.state)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const seconds = (performance.now() - t0) / 1000;
  const out = await fetch(`${api}/jobs/${posted.id}/output`, { headers: { cookie } });
  const bytes = status.state === 'succeeded' ? (await out.arrayBuffer()).byteLength : 0;
  const ledger = psql(`select count(*), coalesce(sum(cost_micros),0), coalesce(sum(estimated_cost_micros),0), coalesce(sum(tokens_in+tokens_out),0) from ledger_events where job_id = '${posted.id}'`).split('|').map(Number);
  return { n, job: posted.id, state: status.state, seconds, outputBytes: bytes, lowConfidenceCount: status.low_confidence_count, errorCode: status.error_code, ledgerRows: ledger[0], costMicros: ledger[1], estimatedCostMicros: ledger[2], tokens: ledger[3] };
}

const quantile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.ceil(q * s.length) - 1); // nearest rank
  return s[Math.max(0, i)];
};

const rows = [];
for (let n = 1; n <= samples; n += 1) {
  const r = await oneSample(n);
  rows.push(r);
  console.log(JSON.stringify(r));
}
const ok = rows.filter((r) => r.state === 'succeeded');
const secs = ok.map((r) => r.seconds);
const summary = {
  file: basename(file),
  samples: rows.length,
  succeeded: ok.length,
  p50_s: secs.length ? quantile(secs, 0.5) : null,
  p95_s_nearest_rank: secs.length ? quantile(secs, 0.95) : null,
  min_s: secs.length ? Math.min(...secs) : null,
  max_s: secs.length ? Math.max(...secs) : null,
  cost_micros_per_job: ok.length ? ok.reduce((a, r) => a + r.costMicros, 0) / ok.length : null,
  ledger_rows_total: rows.reduce((a, r) => a + r.ledgerRows, 0),
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync(args.out, JSON.stringify({ summary, rows }, null, 2));
