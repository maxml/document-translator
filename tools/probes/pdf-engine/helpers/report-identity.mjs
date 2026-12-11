#!/usr/bin/env node
// Turns logging-translator JSONL logs into facts about the translator command.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function mergeRecords(events) {
  const byId = new Map();
  for (const ev of events ?? []) {
    if (ev === null || typeof ev !== 'object') continue;
    const t = isNum(ev.t) ? ev.t : null;
    if (ev.event === 'start') {
      if (byId.has(ev.id)) continue;
      byId.set(ev.id, {
        id: ev.id,
        pid: ev.pid ?? null,
        start: t,
        end: null,
        lastTick: null,
        argv: Array.isArray(ev.argv) ? ev.argv : [],
        envNames: Array.isArray(ev.env_names) ? ev.env_names : [],
        stdinBytes: ev.stdin_bytes ?? null,
        src: ev.src ?? null,
        out: null,
      });
      continue;
    }
    const call = byId.get(ev.id);
    if (!call) continue;
    if (ev.event === 'tick') {
      if (t !== null) call.lastTick = t;
    } else if (ev.event === 'end') {
      call.end = t;
      call.out = ev.out ?? null;
    } else if (ev.event === 'error') {
      call.end = t;
    }
  }
  return [...byId.values()];
}

export function maxInFlight(calls) {
  let top = -Infinity;
  for (const c of calls) {
    for (const v of [c.start, c.end, c.lastTick]) if (isNum(v) && v > top) top = v;
  }
  const points = [];
  for (const c of calls) {
    if (!isNum(c.start)) continue;
    let end = isNum(c.end) ? c.end : top;
    if (end <= c.start) {
      if (isNum(c.end)) continue;
      end = Infinity;
    }
    points.push([c.start, 1], [end, -1]);
  }
  points.sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  let cur = 0;
  let best = 0;
  for (const [, d] of points) {
    cur += d;
    if (cur > best) best = cur;
  }
  return best;
}

function countBySrc(calls) {
  const counts = new Map();
  for (const c of calls) counts.set(c.src, (counts.get(c.src) ?? 0) + 1);
  return counts;
}

export function repeatStats(calls) {
  const counts = countBySrc(calls);
  let repeatedStrings = 0;
  let maxRepeat = 0;
  for (const n of counts.values()) {
    if (n > 1) repeatedStrings += 1;
    if (n > maxRepeat) maxRepeat = n;
  }
  return { requests: calls.length, distinct: counts.size, repeatedStrings, maxRepeat };
}

export function sameStringSet(callsA, callsB) {
  const a = new Set(callsA.map((c) => c.src));
  const b = new Set(callsB.map((c) => c.src));
  const onlyInFirst = [...a].filter((s) => !b.has(s)).sort();
  const onlyInSecond = [...b].filter((s) => !a.has(s)).sort();
  return { same: onlyInFirst.length === 0 && onlyInSecond.length === 0, onlyInFirst, onlyInSecond };
}

export function extraInputs(calls, baselineEnvNames) {
  const base = new Set(baselineEnvNames ?? []);
  const argvs = [];
  const seenArgv = new Set();
  const extra = new Set();
  let stdinOnlyText = true;
  for (const c of calls) {
    const key = JSON.stringify(c.argv);
    if (!seenArgv.has(key)) {
      seenArgv.add(key);
      argvs.push(c.argv);
    }
    for (const n of c.envNames) if (!base.has(n) && !n.startsWith('PROBE_')) extra.add(n);
    if (c.stdinBytes !== Buffer.byteLength(String(c.src ?? ''), 'utf8')) stdinOnlyText = false;
  }
  return { argvs, extraEnv: [...extra].sort(), stdinOnlyText };
}

export function timeoutObservation(calls, src) {
  const mine = calls.filter((c) => c.src === src);
  let longest = null;
  for (const c of mine) {
    if (c.end !== null || !isNum(c.lastTick) || !isNum(c.start)) continue;
    const d = c.lastTick - c.start;
    if (longest === null || d > longest) longest = d;
  }
  return {
    attempts: mine.length,
    timeoutSeconds: longest === null ? null : Math.round(longest),
    answered: mine.filter((c) => c.end !== null).length,
  };
}

export function pickTimeoutString(calls) {
  const stats = new Map();
  for (const c of calls) {
    let s = stats.get(c.src);
    if (!s) {
      s = { n: 0, answered: false };
      stats.set(c.src, s);
    }
    s.n += 1;
    if (c.end !== null) s.answered = true;
  }
  let pool = [...stats].filter(([, s]) => !s.answered);
  if (pool.length === 0) pool = [...stats];
  let best;
  let fewest = Infinity;
  for (const [src, s] of pool) {
    if (s.n < fewest) {
      fewest = s.n;
      best = src;
    }
  }
  return best;
}

const ascii = (s) =>
  String(s).replace(/[^\x20-\x7e]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));

export function formatIdentity({ label, records, baselineEnv }) {
  const calls = records;
  const rep = repeatStats(calls);
  const inputs = extraInputs(calls, baselineEnv);
  const args = inputs.argvs.length > 0 ? inputs.argvs[0].slice(1).map(ascii).join(' ') : '';
  return [
    `[${ascii(label)}]`,
    `requests=${rep.requests}`,
    `distinct_strings=${rep.distinct}`,
    `max_in_flight=${maxInFlight(calls)}`,
    `strings_requested_more_than_once=${rep.repeatedStrings}`,
    `most_requests_for_one_string=${rep.maxRepeat}`,
    `argument_vectors=${inputs.argvs.length}`,
    `translator_arguments=${args === '' ? 'none' : args}`,
    `extra_environment_names=${inputs.extraEnv.length > 0 ? inputs.extraEnv.map(ascii).join(',') : 'none'}`,
    `stdin=${inputs.stdinOnlyText ? 'text only' : 'text and extra data'}`,
  ].join('\n') + '\n';
}

class UsageError extends Error {}

function readLog(file) {
  const events = [];
  readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === '') return;
    try {
      events.push(JSON.parse(line));
    } catch {
      throw new UsageError(`${file}: line ${i + 1} is not JSON`);
    }
  });
  return events;
}

function main(args) {
  const [cmd, ...rest] = args;
  if (cmd === 'identity' && rest.length === 3) {
    const [label, envFile, log] = rest;
    const baselineEnv = readFileSync(envFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return formatIdentity({ label, records: mergeRecords(readLog(log)), baselineEnv });
  }
  if (cmd === 'compare' && rest.length === 2) {
    const a = mergeRecords(readLog(rest[0]));
    const b = mergeRecords(readLog(rest[1]));
    const r = sameStringSet(a, b);
    return [
      `same_string_set=${r.same ? 'yes' : 'no'}`,
      `distinct_strings_first=${repeatStats(a).distinct}`,
      `distinct_strings_second=${repeatStats(b).distinct}`,
      `only_in_first=${r.onlyInFirst.length}`,
      `only_in_second=${r.onlyInSecond.length}`,
    ].join('\n') + '\n';
  }
  if (cmd === 'timeout' && rest.length === 1) {
    const calls = mergeRecords(readLog(rest[0]));
    const src = pickTimeoutString(calls);
    const o = timeoutObservation(calls, src);
    return `attempts=${o.attempts}\nanswered=${o.answered}\n` +
      `timeout_seconds=${o.timeoutSeconds === null ? 'unknown' : o.timeoutSeconds}\n`;
  }
  throw new UsageError(
    'usage: report-identity.mjs identity LABEL BASELINE_ENV_FILE LOG.jsonl | compare LOG_A LOG_B | timeout LOG');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  }
}
