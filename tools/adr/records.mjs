import fs from 'node:fs';
import path from 'node:path';

export const SECTION_NAMES = [
  'Context and problem statement',
  'Decision drivers',
  'Considered options',
  'Decision outcome',
  'Pros and cons of the options',
  'Questions asked and results',
  'Not tested',
  'Known differences not measured',
  'Reproduce',
  'Links',
];
export const DECISION_SUBSECTIONS = [
  'Consequences',
  'Measured rows for the choice',
  'Measured rows against the choice',
  'Exposure to differences not measured',
];
export const FRONT_FIELDS = ['status', 'deciders', 'date', 'confidence'];
export const STATUSES = ['proposed', 'accepted', 'rejected', 'deprecated', 'superseded'];
export const RECORD_NAME_RE = /^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = '```';

function splitLines(text) {
  return text.split('\n').map((line) => line.replace(/\r$/, ''));
}

export function parseFront(text) {
  const lines = splitLines(text);
  if (lines[0] !== '---') return null;
  const close = lines.indexOf('---', 1);
  if (close === -1) return null;
  const fields = Object.create(null);
  const order = [];
  for (const line of lines.slice(1, close)) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    if (key in fields) continue;
    fields[key] = line.slice(colon + 1).trim();
    order.push(key);
  }
  return { fields, order, bodyStart: close + 1 };
}

export function parseHeadings(text) {
  const lines = splitLines(text);
  const found = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (line.startsWith(FENCE)) {
      fenced = !fenced;
      return;
    }
    const m = fenced ? null : HEADING_RE.exec(line);
    if (m) {
      found.push({ level: m[1].length, text: m[2].trim(), line: index, end: lines.length, treeEnd: lines.length });
    }
  });
  found.forEach((h, i) => {
    if (i + 1 < found.length) h.end = found[i + 1].line;
    const next = found.slice(i + 1).find((o) => o.level <= h.level);
    if (next) h.treeEnd = next.line;
  });
  return found;
}

export function sectionText(text, heading, tree = false) {
  const stop = tree ? heading.treeEnd : heading.end;
  return splitLines(text).slice(heading.line + 1, stop).join('\n');
}

export function titleOf(text) {
  const top = parseHeadings(text).find((h) => h.level === 1);
  return top ? top.text : null;
}

export function slugOf(title) {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function listRecordFiles(root) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(root, 'docs', 'adr'), { withFileTypes: true });
  } catch {
    throw new Error('docs/adr is missing');
  }
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name)
    .filter((n) => n !== 'README.md' && n !== '0000-template.md')
    .sort();
}

export function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

export function recordNumber(file) {
  const m = RECORD_NAME_RE.exec(file);
  return m ? m[1] : null;
}
