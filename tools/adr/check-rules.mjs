// Rules that judge one decision record, used by tools/adr/check.mjs.
// Each rule takes one context object and returns [part, detail] pairs. No file is written.

import fs from 'node:fs';
import path from 'node:path';
import { SECTION_NAMES, FRONT_FIELDS, STATUSES, parseFront, parseHeadings, sectionText, readText } from './records.mjs';

const VERSION_RE = /\b\d+\.\d+\.\d+\b/g;
const REGISTRY_RE = /registry read \d{4}-\d{2}-\d{2}/i;
const ID_RE = /^\s*[-*]\s*(D\d+)\b/;
const REJECTED_RE = /^\s*[-*]\s*Rejected because:\s*\S/;
const BAD_RE = /^\s*[-*]\s*Bad,\s*\S/;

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
  if (body === null || countLines(body, ID_RE) > 0) return [];
  return [['known-differences', 'no known difference is listed with an id such as D1']];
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
  if (body === null || countLines(body, REJECTED_RE) >= 2) return [];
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
    const versions = line.match(VERSION_RE);
    if (!versions || REGISTRY_RE.test(line)) return;
    const list = [...new Set(versions)].join(', ');
    out.push(['registry-date', `version ${list} on line ${i + 1} has no "registry read YYYY-MM-DD" date`]);
  });
  return out;
}

function decisionRowsRule(R) {
  if (!sectionOf(R.text, 'Decision outcome')) return [];
  const wanted = [
    ['decision-rows-for', 'Measured rows for the choice'],
    ['decision-rows-against', 'Measured rows against the choice'],
  ];
  const out = [];
  for (const [part, name] of wanted) {
    const body = subsectionOf(R.text, name);
    if (body === null || body.trim() === '') out.push([part, `subsection "${name}" is missing or blank`]);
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
  const phrases = R.ctx.phrases.map((p) => p.toLowerCase());
  const exempt = new Set((tableRows(R.text) || []).map((row) => row.line));
  const out = [];
  R.lines.forEach((line, i) => {
    if (i < R.start || exempt.has(i)) return;
    for (const raw of line.split(/(?<=[.!?])\s+/)) {
      const sentence = raw.trim();
      const low = sentence.toLowerCase();
      if (phrases.some((p) => low.includes(p))) out.push(['wording', `sentence: ${sentence}`]);
    }
  });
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
