// Reads the RESULT lines the k6 script prints, prints one table and checks the claim of the record:
// during a stall the closed model reports a tiny p95, the open model reports the stall.
// usage: node report.mjs <closed-log> <open-log> <open-small-log>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function parseResult(text) {
  const line = text.split('\n').find((l) => l.startsWith('RESULT '));
  if (!line) throw new Error('no RESULT line in the k6 output');
  return JSON.parse(line.slice('RESULT '.length));
}

export const STALL_MS = 3000;

// Returns the list of claims that did not hold. Empty list: the probe reproduced the finding.
export function check({ closed, open, openSmall }) {
  const bad = [];
  if (!(closed.p95_ms < 50)) bad.push(`closed model p95 ${closed.p95_ms} ms is not small (expected < 50 ms)`);
  if (!(open.p95_ms > 1000)) bad.push(`open model p95 ${open.p95_ms} ms does not show the stall (expected > 1000 ms)`);
  if (!(open.max_ms >= STALL_MS * 0.9)) bad.push(`open model max ${open.max_ms} ms is below the stall`);
  // 1000 iterations are offered in 20 s at 50 per second; a loaded machine may drop a few even with enough virtual users.
  if (!(open.dropped_iterations <= 50)) bad.push(`open model dropped ${open.dropped_iterations} iterations with enough virtual users`);
  if (!(openSmall.dropped_iterations > open.dropped_iterations)) bad.push('open model with few virtual users did not drop more than the one with enough');
  return bad;
}

const fmt = (n) => (Math.round(n * 100) / 100).toString();

export function table(rows) {
  const head = ['model', 'max VUs', 'requests', 'median ms', 'p95 ms', 'max ms', 'dropped iterations', 'failed requests'];
  const body = rows.map((r) => [r.label, r.maxVUs, r.requests, fmt(r.median_ms), fmt(r.p95_ms), fmt(r.max_ms), r.dropped_iterations, r.failed_requests]);
  return [head, ...body].map((c) => c.join(' | ')).join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [closedLog, openLog, smallLog] = process.argv.slice(2);
  const closed = parseResult(readFileSync(closedLog, 'utf8'));
  const open = parseResult(readFileSync(openLog, 'utf8'));
  const openSmall = parseResult(readFileSync(smallLog, 'utf8'));
  console.log(`stall injected: ${STALL_MS} ms, once, 5 s into a 20 s run; offered load 50 requests per second (open) or 5 looping users (closed)`);
  console.log(table([
    { ...closed, label: 'closed (constant-vus)' },
    { ...open, label: 'open (constant-arrival-rate)' },
    { ...openSmall, label: 'open, too few virtual users' },
  ]));
  const bad = check({ closed, open, openSmall });
  if (bad.length) {
    for (const b of bad) console.log(`CLAIM FAILED: ${b}`);
    process.exit(1);
  }
  console.log(`closed p95 ${fmt(closed.p95_ms)} ms, open p95 ${fmt(open.p95_ms)} ms: the closed model does not see the stall`);
}
