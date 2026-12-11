// Rules that judge one decision record, used by tools/adr/check.mjs.
// Each rule takes one context object and returns [part, detail] pairs. No file is written.

import fs from 'node:fs';
import path from 'node:path';
import { SECTION_NAMES, FRONT_FIELDS, STATUSES, parseFront, parseHeadings, sectionText, readText } from './records.mjs';

const VERSION_RE = /\b\d+\.\d+\.\d+\b/g;
const VERSION_TWO_RE = /(?<![\w/@.-])((?:[A-Z][A-Za-z0-9_-]*|`[^`\s]+`|[@A-Za-z0-9_.]*[A-Za-z0-9_][-/@][A-Za-z0-9_./@-]*))[\s@=]+v?(\d+\.\d+)(?![\d.])/g;
const VERSION_ONE_RE = /\b([A-Z][A-Za-z0-9_-]*)[ \t@=]+v?(\d+)(?!\.\d|[\d\w])(?=\s*(?:$|[.,;:)]|\s(?:for|as|in|on|with|to|and|or|is|was|which|that|from)\b))/g;
const REGISTRY_DATE_RE = /registry\s+read\s+(\d{4})-(\d{2})-(\d{2})/gi;
const ID_RE = /^\s*[-*]\s*(D\d+)\b/;
const REJECTED_RE = /^\s*[-*]\s*Rejected because:\s*\S/;
const BAD_RE = /^\s*[-*]\s*Bad,\s*\S/;
const VERSION_STOP = new Set([
  'took', 'about', 'around', 'of', 'than', 'is', 'was', 'at', 'by', 'to', 'in',
  'over', 'under', 'for', 'score', 'ratio', 'rate', 'mean', 'median', 'p50',
  'p95', 'p99', 'and', 'or', 'from', 'with', 'only', 'up', 'down', 'minus',
  'plus', 'x', 'section', 'sections', 'chapter', 'step', 'steps', 'figure',
  'table', 'page', 'pages', 'line', 'lines', 'item', 'clause', 'paragraph',
  'part', 'question', 'option', 'run', 'test', 'case', 'phase', 'stage',
  'row', 'rows',
  'situation', 'situations', 'scenario', 'scenarios', 'record', 'records', 'adr', 'ticket', 'tickets', 'epic', 'story', 'issue', 'example', 'examples', 'experiment', 'trial', 'attempt', 'probe', 'worker', 'workers', 'role', 'roles', 'seat', 'seats', 'q', 'd',
  'pi', 'http', 'https', 'status', 'errno', 'sqlstate', 'exit', 'code', 'error',
]);

// Value checks for the front matter fields that have a fixed format.
const FIELD_CHECKS = {
  status: (v) => [...STATUSES].includes(v),
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  confidence: (v) => ['high', 'medium', 'low'].includes(v),
};

function sectionOf(text, name) {
  return parseHeadings(text).find((h) => h.level === 2 && h.text === name) || null;
}

// Body of a level-2 section, or null when the section is missing.
function bodyOf(text, name, tree = false) {
  const heading = sectionOf(text, name);
  return heading ? sectionText(text, heading, tree) : null;
}

// Body of a level-3 heading inside the Decision outcome tree, or null.
function subsectionOf(text, name) {
  const parent = sectionOf(text, 'Decision outcome');
  if (!parent) return null;
  const sub = parseHeadings(text).find(
    (h) => h.level === 3 && h.text === name && h.line > parent.line && h.line < parent.treeEnd,
  );
  return sub ? sectionText(text, sub) : null;
}

function splitLines(body) {
  return body.split(/\r?\n/);
}

function countLines(body, re) {
  return splitLines(body).filter((line) => re.test(line)).length;
}

function normalizeSentence(raw) {
  return raw.normalize('NFKC').replace(/[*_`~\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
    .replace(/\s+/gu, ' ').toLowerCase().trim();
}

function tableIds(text) {
  const ids = new Set();
  for (const row of tableRows(text) || []) {
    const first = cellsOf(row.text)[0] || '';
    const token = first.split(/\s+/)[0];
    if (/^Q\d+$/.test(token)) ids.add(token);
  }
  return ids;
}

// Mark every line inside a fenced code block, fence lines included.
function fenceMask(lines) {
  let open = false;
  return lines.map((line) => {
    if (line.trim().startsWith('```')) {
      open = !open;
      return true;
    }
    return open;
  });
}

// Data rows of the questions table as { line, text }, or null without the section.
function tableRows(text) {
  const heading = sectionOf(text, 'Questions asked and results');
  if (!heading) return null;
  const rows = splitLines(sectionText(text, heading))
    .map((raw, i) => ({ line: heading.line + 1 + i, text: raw.trim() }))
    .filter((row) => row.text.startsWith('|'));
  return rows.slice(2); // the first table line is the header, the second the separator
}

function cellsOf(row) {
  return row.split('|').slice(1, -1).map((cell) => cell.trim());
}

export function probesOf(text) {
  const body = bodyOf(text, 'Reproduce', true);
  if (body === null) return [];
  const found = [...body.matchAll(/tools\/probes\/([A-Za-z0-9][A-Za-z0-9._-]*)/g)];
  return [...new Set(found.map((m) => m[1].replace(/\.+$/, '')))].sort();
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// True when the directory holds a regular file with size > 0 at any depth.
function hasOutput(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return hasOutput(full);
    return entry.isFile() && fs.statSync(full).size > 0;
  });
}

function headerRule(R) {
  if (!R.front) return [['header', 'front matter is missing']];
  const out = [];
  for (const name of FRONT_FIELDS) {
    const value = String(R.front.fields[name] ?? '').trim();
    const check = FIELD_CHECKS[name];
    if (value === '') {
      out.push(['header', `front matter field ${name} is missing or empty`]);
    } else if (check && !check(value)) {
      out.push(['header', `front matter field ${name} has invalid value "${value}"`]);
    }
  }
  return out;
}

function sectionRule(R) {
  const missing = SECTION_NAMES.filter((name) => !sectionOf(R.text, name));
  return missing.map((name) => ['section', `missing section "${name}"`]);
}

function notTestedRule(R) {
  const body = bodyOf(R.text, 'Not tested');
  if (body === null || body.trim() !== '') return [];
  return [['not-tested', 'section "Not tested" is blank']];
}

function knownDifferencesRule(R) {
  const body = bodyOf(R.text, 'Known differences not measured');
  if (body === null) return [];
  const out = [];
  if (countLines(body, ID_RE) === 0) {
    return [['known-differences', 'no known difference is listed with an id such as D1']];
  }
  for (const line of splitLines(body)) {
    const listItem = /^\s*(?:[-*+]|\d+[.)])\s/.test(line);
    if (listItem && !ID_RE.test(line)) {
      out.push(['known-differences', 'a known difference is listed without an id such as D1']);
    }
  }
  return out;
}

function questionsRule(R) {
  const rows = tableRows(R.text);
  if (rows === null) return [];
  if (rows.length === 0) return [['questions', 'the results table has no data row']];
  const out = [];
  rows.forEach((row, i) => {
    if (cellsOf(row.text).includes('')) out.push(['questions', `table row ${i + 1} has an empty cell`]);
  });
  return out;
}

function reproduceRule(R) {
  if (!sectionOf(R.text, 'Reproduce')) return [];
  const probes = probesOf(R.text);
  if (probes.length === 0) return [['reproduce', 'Reproduce section refers to no probe under tools/probes']];
  const out = [];
  for (const p of probes) {
    const dir = path.join(R.ctx.root, 'tools', 'probes', p);
    if (!isFile(path.join(dir, 'run.sh'))) out.push(['probe-run-sh', `probe ${p} has no run.sh file`]);
    if (!hasOutput(path.join(dir, 'output'))) out.push(['probe-output', `probe ${p} has no non-empty output file`]);
  }
  return out;
}

function rejectedRule(R) {
  const body = bodyOf(R.text, 'Pros and cons of the options', true);
  if (body === null) return [];
  const lines = splitLines(body);
  const mask = fenceMask(lines);
  const decision = bodyOf(R.text, 'Decision outcome', false) || '';
  const found = /Chosen option:\s*([^,.\n]+?)\s*(?:[,.]|$|\sbecause\b)/im.exec(decision);
  const chosen = found ? found[1].trim().toLowerCase() : null;
  let inOption = false;
  let count = 0;
  let counted = false;
  let skip = false;
  lines.forEach((line, i) => {
    if (mask[i]) return;
    if (line.startsWith('### ')) {
      inOption = true;
      counted = false;
      skip = chosen !== null && line.slice(4).trim().toLowerCase() === chosen;
    } else if (inOption && !skip && !counted && REJECTED_RE.test(line)) {
      counted = true;
      count += 1;
    }
  });
  if (count >= 2) return [];
  return [['rejected-options', 'fewer than 2 options carry a "Rejected because:" line']];
}

function consequenceRule(R) {
  if (!sectionOf(R.text, 'Decision outcome')) return [];
  const sub = subsectionOf(R.text, 'Consequences');
  if (sub !== null && countLines(sub, BAD_RE) > 0) return [];
  return [['bad-consequence', 'Consequences has no "Bad," line']];
}

function registryRule(R) {
  const mask = fenceMask(R.lines);
  const out = [];
  R.lines.forEach((line, i) => {
    if (i < R.start || mask[i]) return;
    let hasRealDate = false;
    for (const match of line.matchAll(REGISTRY_DATE_RE)) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(Date.UTC(year, month - 1, day));
      date.setUTCFullYear(year);
      if (month >= 1 && month <= 12 && day >= 1
        && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day) {
        hasRealDate = true;
      } else {
        out.push(['registry-date', `registry read date ${match[1]}-${match[2]}-${match[3]} is not a real calendar date`]);
      }
    }
    const versions = line.match(VERSION_RE) || [];
    for (const match of line.matchAll(VERSION_TWO_RE)) {
      const [, word, version] = match;
      if (VERSION_STOP.has(word.replaceAll('`', '').toLowerCase())) continue;
      const following = line.slice(match.index + match[0].length);
      if (/^\s*(?:%|(?:ms|s|sec|secs|second|seconds|min|mins|minute|minutes|hour|hours|kb|mb|gb|x|times|per|row|rows|file|files|item|items)\b)/i.test(following)) continue;
      versions.push(version);
    }
    for (const match of line.matchAll(VERSION_ONE_RE)) {
      if (VERSION_STOP.has(match[1].toLowerCase())) continue;
      if (/^0\d/.test(match[2])) continue;
      versions.push(match[2]);
    }
    if (versions.length && !hasRealDate) {
      const list = [...new Set(versions)].join(', ');
      out.push(['registry-date', `version ${list} on line ${i + 1} has no "registry read YYYY-MM-DD" date`]);
    }
  });
  return out;
}

function decisionRowsRule(R) {
  if (!sectionOf(R.text, 'Decision outcome')) return [];
  const wanted = [
    ['decision-rows-for', 'Measured rows for the choice'],
    ['decision-rows-against', 'Measured rows against the choice'],
  ];
  const ids = tableIds(R.text);
  const out = [];
  let pointsAtTable = false;
  for (const [part, name] of wanted) {
    const body = subsectionOf(R.text, name);
    if (body === null || body.trim() === '') {
      out.push([part, `subsection "${name}" is missing or blank`]);
      continue;
    }
    const tokens = splitLines(body).map((line) => {
      const stripped = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/^[*_`\s]+/, '');
      return stripped.split(/\s+/)[0].replace(/[\p{P}*_`]+$/u, '');
    });
    if (!tokens.some((t) => /^Q\d+$/.test(t))) {
      out.push([part, `subsection "${name}" has no row that starts with a question id`]);
    }
    if (tokens.some((t) => ids.has(t))) pointsAtTable = true;
  }
  if (!pointsAtTable && out.length === 0 && (tableRows(R.text) || []).length > 0) {
    out.push(['decision-difference', 'the decision names no measured row that points at a row of the results table']);
  }
  return out;
}

function exposureRule(R) {
  const known = bodyOf(R.text, 'Known differences not measured');
  if (known === null || !sectionOf(R.text, 'Decision outcome')) return [];
  const ids = new Set(splitLines(known).map((line) => ID_RE.exec(line)).filter(Boolean).map((m) => m[1]));
  const sub = subsectionOf(R.text, 'Exposure to differences not measured');
  const out = [];
  for (const id of ids) {
    const re = new RegExp('^\\s*[-*]\\s*' + id + '\\b[^\\n]*exposed \\((yes|no)\\)[^\\n]*ticket:\\s*DT-\\d+', 'i');
    const ok = sub !== null && splitLines(sub).some((line) => re.test(line));
    if (!ok) out.push(['decision-exposure', `no line with exposed (yes|no) and ticket: DT-n for ${id}`]);
  }
  return out;
}

function wordingRule(R) {
  const phrases = R.ctx.phrases.map(normalizeSentence);
  const patterns = R.ctx.patterns.map((source) => new RegExp(source, 'iu'));
  const exempt = new Set((tableRows(R.text) || []).map((row) => row.line));
  const out = [];
  const seen = new Set();
  let block = [];
  const checkBlock = () => {
    if (block.length === 0) return;
    const joined = block.join(' ');
    for (const raw of joined.split(/(?<=[.!?])\s+/)) {
      const sentence = raw.trim();
      const normalized = normalizeSentence(sentence);
      if (seen.has(sentence)) continue;
      const scoped = !sentence.trimStart().startsWith('|') && /\bq\d+\b/.test(normalized);
      if (!scoped && (phrases.some((phrase) => normalized.includes(phrase))
        || patterns.some((pattern) => pattern.test(normalized)))) {
        seen.add(sentence);
        out.push(['wording', `sentence: ${sentence}`]);
      }
    }
    block = [];
  };
  R.lines.forEach((line, i) => {
    if (i < R.start) return;
    if (exempt.has(i) || line.trim() === '') {
      checkBlock();
      return;
    }
    if (/^\s*(?:#|(?:[-*+]\s+|\d+[.)]\s+)|\|)/.test(line)) checkBlock();
    block.push(line);
  });
  checkBlock();
  return out;
}

const RULES = [
  headerRule,
  sectionRule,
  notTestedRule,
  knownDifferencesRule,
  questionsRule,
  reproduceRule,
  rejectedRule,
  consequenceRule,
  registryRule,
  decisionRowsRule,
  exposureRule,
  wordingRule,
];

export function checkRecord(file, text, ctx) {
  const front = parseFront(text);
  const R = { text, ctx, front, lines: splitLines(text), start: front ? front.bodyStart : 0 };
  return RULES.flatMap((rule) => rule(R)).map(([part, detail]) => ({ record: file, part, detail }));
}
