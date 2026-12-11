import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECTION_NAMES, DECISION_SUBSECTIONS, FRONT_FIELDS, RECORD_NAME_RE, parseFront, parseHeadings, sectionText, slugOf, listRecordFiles, readText, recordNumber } from './records.mjs';
import { checkRecord, probesOf } from './check-rules.mjs';

const root = process.cwd();
const scriptDir = path.dirname(fileURLToPath(import.meta.url));

function errorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message || 'Unknown error';
}

function isValidPattern(source) {
  if (typeof source !== 'string' || source.length === 0) return false;
  try {
    new RegExp(source, 'iu');
    return true;
  } catch {
    return false;
  }
}

function listedStatus(record, hasFindings) {
  if (hasFindings) return 'rejected';
  return record.status ?? 'unknown';
}

function loadPhrases() {
  const file = path.join(scriptDir, 'wording.json');
  const value = JSON.parse(readFileSync(file, 'utf8'));
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('wording.json must contain an object');
  }
  if (!Array.isArray(value.phrases) ||
      !value.phrases.every(phrase => typeof phrase === 'string' && phrase.length > 0)) {
    throw new Error('wording.json phrases must be an array of non-empty strings');
  }
  const patterns = value.patterns === undefined ? [] : value.patterns;
  if (!Array.isArray(patterns) || !patterns.every(isValidPattern)) {
    throw new Error('wording.json patterns must be an array of valid regular expressions');
  }
  return { phrases: value.phrases, patterns };
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortFindings(findings) {
  return findings.sort((left, right) =>
    compareText(left.record, right.record) ||
    compareText(left.part, right.part) ||
    compareText(left.detail, right.detail));
}

function runRecords() {
  const files = listRecordFiles(root);
  const { phrases, patterns } = loadPhrases();
  const findings = [];
  const records = [];
  const probes = new Map();

  for (const file of files) {
    if (!RECORD_NAME_RE.test(file)) {
      findings.push({
        record: file,
        part: 'filename',
        detail: 'filename does not match the required pattern',
      });
      continue;
    }
    const text = readText(path.join(root, 'docs', 'adr', file));
    const ownFindings = checkRecord(file, text, { root, phrases, patterns });
    findings.push(...ownFindings);
    records.push({
      file,
      number: recordNumber(file),
      status: parseFront(text)?.fields.status ?? null,
    });
    for (const probe of probesOf(text)) {
      let names = probes.get(probe);
      if (!names) {
        names = [];
        probes.set(probe, names);
      }
      names.push(file);
    }
  }

  for (const [probe, names] of probes) {
    if (names.length < 2) continue;
    for (const file of names) {
      const others = names.filter(name => name !== file);
      findings.push({
        record: file,
        part: 'probe-shared',
        detail: `${probe} is also named by ${others.join(', ')}`,
      });
    }
  }
  sortFindings(findings);
  return { ok: findings.length === 0, findings, records };
}

function checkOrder(actualHeadings, expectedNames) {
  const actual = actualHeadings.map(heading => heading.text)
    .filter(name => expectedNames.includes(name));
  const present = new Set(actual);
  const expected = expectedNames.filter(name => present.has(name));
  if (actual.length !== expected.length ||
      actual.some((name, index) => name !== expected[index])) {
    return false;
  }
  return true;
}

function runTemplate() {
  const file = path.join(root, 'docs', 'adr', '0000-template.md');
  const text = readText(file);
  const findings = [];
  const add = detail => findings.push({
    record: '0000-template.md',
    part: 'template',
    detail,
  });
  const front = parseFront(text);

  if (!front) {
    add('front matter is missing');
  } else {
    for (const field of FRONT_FIELDS) {
      if (!Object.hasOwn(front.fields, field)) {
        add(`front matter field "${field}" is missing`);
      }
    }
    if (FRONT_FIELDS.every(field => Object.hasOwn(front.fields, field))) {
      const actualFields = front.order.filter(field => FRONT_FIELDS.includes(field));
      if (actualFields.some((field, index) => field !== FRONT_FIELDS[index]) ||
          actualFields.length !== FRONT_FIELDS.length) {
        add('front matter fields are not in the required order');
      }
    }
  }

  const headings = parseHeadings(text);
  const sections = headings.filter(heading =>
    heading.level === 2 && SECTION_NAMES.includes(heading.text));
  for (const name of SECTION_NAMES) {
    if (!sections.some(heading => heading.text === name)) {
      add(`section "${name}" is missing`);
    }
  }
  if (!checkOrder(sections, SECTION_NAMES)) {
    add('sections are not in the required order');
  }

  const decision = sections.find(heading => heading.text === 'Decision outcome');
  const subsectionHeadings = decision
    ? headings.filter(heading =>
      heading.level === 3 &&
      heading.line > decision.line &&
      heading.line < decision.treeEnd &&
      DECISION_SUBSECTIONS.includes(heading.text))
    : [];
  for (const name of DECISION_SUBSECTIONS) {
    if (!subsectionHeadings.some(heading => heading.text === name)) {
      add(`subsection "${name}" is missing`);
    }
  }
  if (!checkOrder(subsectionHeadings, DECISION_SUBSECTIONS)) {
    add('subsections are not in the required order');
  }

  const consequences = subsectionHeadings.find(heading =>
    heading.text === 'Consequences');
  if (consequences) {
    const body = sectionText(text, consequences);
    if (!body.split('\n').some(line => /^\s*[-*]\s*Good,/.test(line))) {
      add('Consequences has no "Good," line');
    }
    if (!body.split('\n').some(line => /^\s*[-*]\s*Bad,/.test(line))) {
      add('Consequences has no "Bad," line');
    }
  }

  const pros = sections.find(heading => heading.text === 'Pros and cons of the options');
  if (pros) {
    const body = sectionText(text, pros, true);
    if (!body.split('\n').some(line => /^\s*[-*]\s*Rejected because:/.test(line))) {
      add('Pros and cons has no "Rejected because:" line');
    }
  }
  return { ok: findings.length === 0, findings };
}

function runRequire(number, ids) {
  const files = listRecordFiles(root);
  const file = files.find(name => name.startsWith(`${number}-`));
  if (!file) {
    return {
      ok: false,
      findings: [{
        record: number,
        part: 'record-missing',
        detail: `no record ${number}`,
      }],
    };
  }
  const text = readText(path.join(root, 'docs', 'adr', file));
  const findings = [];
  for (const id of ids) {
    const matches = parseHeadings(text)
      .filter(heading => slugOf(heading.text) === id);
    if (matches.length === 0) {
      findings.push({ record: file, part: id, detail: 'missing' });
      continue;
    }
    if (!matches.some(heading => sectionText(text, heading).trim().length > 0)) {
      findings.push({ record: file, part: id, detail: 'empty' });
    }
  }
  return { ok: findings.length === 0, findings };
}

const NUMBER_RE = /(?<![\d.\w])\d+(?:\.\d+)?(?![\d\w]|\.\d)/g;

function resultRows(text) {
  const headings = parseHeadings(text);
  const heading = headings.find(item => item.level === 2 && item.text === 'Questions asked and results');
  if (!heading) return [];
  const lines = sectionText(text, heading).split(/\r?\n/);
  const tableLines = lines.map(line => line.trim()).filter(line => line.startsWith('|'));
  if (tableLines.length === 0) return [];
  const splitCells = line => line.split('|').slice(1, -1).map(cell => cell.trim());
  const header = splitCells(tableLines[0]).map(cell => cell.toLowerCase());
  const resultIndex = header.indexOf('result') >= 0 ? header.indexOf('result') : header.length - 1;
  const outputIndex = header.indexOf('output');
  return tableLines.slice(2).map(row => {
    const cells = splitCells(row);
    const numbers = new Map();
    for (const written of (cells[resultIndex] ?? '').match(NUMBER_RE) ?? []) {
      if (!numbers.has(Number(written))) numbers.set(Number(written), written);
    }
    const citation = outputIndex < 0 ? null : (cells[outputIndex] ?? '').trim();
    return { question: cells[0] ?? '', numbers, citation };
  });
}

function regularFiles(directory) {
  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry);
    const stats = statSync(target);
    if (stats.isDirectory()) {
      files.push(...regularFiles(target));
    } else if (stats.isFile()) {
      files.push(target);
    }
  }
  return files;
}

function parseCitation(citation) {
  const references = [];
  if (typeof citation !== 'string') return references;
  for (const part of citation.split(';')) {
    const trimmed = part.trim();
    if (trimmed === '') continue;
    const colon = trimmed.indexOf(':');
    if (colon < 1) continue;
    const file = trimmed.slice(0, colon).trim();
    if (file === '') continue;
    references.push({ file, locator: trimmed.slice(colon + 1).trim() });
  }
  return references;
}

// committed: array of { probe, dir, files } for the probes the record names.
// Returns the union of cited lines (keyed by file and line number) and the
// problems found while resolving the references.
function boundLines(references, committed) {
  const bound = new Map();
  const problems = [];
  const probeNames = committed.map(entry => entry.probe);
  for (const { file, locator } of references) {
    let candidates = committed;
    let wanted = file;
    const prefixed = committed.find(entry => file.startsWith(`${entry.probe}/`));
    if (prefixed) {
      candidates = [prefixed];
      wanted = file.slice(prefixed.probe.length + 1);
    }
    // Collect every match across the candidate probes, not just the first one.
    const matches = [];
    for (const entry of candidates) {
      const hitPath = entry.files.find(candidate =>
        path.relative(entry.dir, candidate).split(path.sep).join('/') === wanted);
      if (hitPath) matches.push({ probe: entry.probe, path: hitPath });
    }
    if (matches.length === 0) {
      problems.push(`cited file ${file} is not in the committed output of ${probeNames.join(', ')}`);
      continue;
    }
    if (matches.length > 1) {
      problems.push(`cited file ${file} is in more than one probe (${matches.map(match => match.probe).join(', ')}); write it as <probe>/${file}`);
      continue;
    }
    const found = matches[0].path;
    const fileLines = readFileSync(found, 'utf8').split(/\r?\n/);
    if (fileLines.length > 0 && fileLines.at(-1) === '') fileLines.pop();
    const count = fileLines.length;
    const range = /^(\d+)(?:-(\d+))?$/.exec(locator);
    if (range) {
      const start = Number(range[1]);
      const end = range[2] === undefined ? start : Number(range[2]);
      if (start < 1 || start > count || end < start) {
        problems.push(`cites lines ${locator} of ${file}, which are not in the file (${count} lines)`);
        continue;
      }
      for (let number = start; number <= Math.min(end, count); number += 1) {
        bound.set(`${found}:${number}`, fileLines[number - 1]);
      }
      continue;
    }
    if (locator.length < 3) {
      problems.push('cites a needle shorter than 3 characters');
      continue;
    }
    let hit = false;
    fileLines.forEach((line, index) => {
      if (line.includes(locator)) {
        hit = true;
        bound.set(`${found}:${index + 1}`, line);
      }
    });
    if (!hit) problems.push(`cites "${locator}" in ${file}, which is on no line`);
  }
  return { bound, problems };
}

function runCompare(record) {
  let files = listRecordFiles(root);
  if (record !== null) {
    const selected = files.find(file => file === record || file.startsWith(`${record}-`));
    if (!selected) {
      return { ok: false, findings: [{ record, part: 'record-missing', detail: `no record ${record}` }] };
    }
    files = [selected];
  }
  const findings = [];
  for (const file of files.filter(file => RECORD_NAME_RE.test(file))) {
    const text = readText(path.join(root, 'docs', 'adr', file));
    const rows = resultRows(text);
    if (rows.every(row => row.numbers.size === 0)) continue;
    const probes = probesOf(text);
    if (probes.length === 0) {
      findings.push({ record: file, part: 'compare-output', detail: 'the record quotes numbers and names no probe' });
      continue;
    }
    const committed = [];
    for (const probe of probes) {
      const dir = path.join(root, 'tools', 'probes', probe, 'output');
      const outputFiles = regularFiles(dir);
      if (outputFiles.length === 0) {
        findings.push({ record: file, part: 'compare-output', detail: `probe ${probe} has no committed output` });
      }
      committed.push({ probe, dir, files: outputFiles });
    }
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (row.numbers.size === 0) continue;
      const label = `table row ${index + 1} (${row.question.slice(0, 40)})`;
      const report = detail => findings.push({ record: file, part: 'compare-output', detail });
      const references = parseCitation(row.citation);
      if (references.length === 0) {
        report(`${label}: quotes numbers and cites no output`);
        continue;
      }
      const { bound, problems } = boundLines(references, committed);
      for (const problem of problems) report(`${label}: ${problem}`);
      if (bound.size > 12) {
        report(`${label}: cites ${bound.size} lines; a row may cite at most 12, so cite the lines that hold its numbers`);
        continue;
      }
      if (problems.length > 0) continue;
      const boundNumbers = new Set();
      for (const line of bound.values()) {
        for (const written of line.match(NUMBER_RE) ?? []) boundNumbers.add(Number(written));
      }
      for (const [number, written] of row.numbers) {
        if (!boundNumbers.has(number)) {
          report(`${label}: number ${written} is not in the cited lines (${row.citation})`);
        }
      }
    }
  }
  return { ok: findings.length === 0, findings };
}

function parseArguments(args) {
  let json = false;
  let mode = null;
  let values = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      if (json) throw new Error('duplicate --json argument');
      json = true;
      continue;
    }
    if (arg === '--template') {
      if (mode !== null) throw new Error('only one mode may be selected');
      mode = 'template';
      continue;
    }
    if (arg === '--compare-output') {
      if (mode !== null) throw new Error('only one mode may be selected');
      mode = 'compare';
      const next = args[index + 1];
      values = { record: next !== undefined && !next.startsWith('--') ? next : null };
      if (values.record !== null) index += 1;
      continue;
    }
    if (arg === '--require') {
      if (mode !== null) throw new Error('only one mode may be selected');
      const number = args[index + 1];
      const list = args[index + 2];
      if (!number || !list || number.startsWith('--') || list.startsWith('--')) {
        throw new Error('--require needs a number and an id list');
      }
      values = { number, list };
      mode = 'require';
      index += 2;
      continue;
    }
    throw new Error(`unexpected argument: ${arg}`);
  }
  if (mode === 'require') {
    const ids = values.list.split(',').map(id => id.trim());
    if (ids.length === 0 || ids.some(id => id.length === 0)) {
      throw new Error('--require needs non-empty ids');
    }
    return { json, mode, number: values.number, ids };
  }
  if (mode === 'compare') {
    return { json, mode, record: values.record };
  }
  return { json, mode };
}

function emit(result, json, mode) {
  if (json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = result.error ? 2 : result.ok ? 0 : 1;
    return;
  }
  if (result.error) {
    process.stderr.write(`error: ${result.error}\n`);
    process.exitCode = 2;
    return;
  }
  if (mode === null && result.records) {
    for (const record of result.records) {
      const hasFindings = result.findings.some(finding => finding.record === record.file);
      const status = listedStatus(record, hasFindings);
      process.stdout.write(`${record.number} ${status} ${record.file}\n`);
    }
  }
  for (const finding of result.findings) {
    process.stdout.write(`${finding.record}: ${finding.part}: ${finding.detail}\n`);
  }
  if (mode === 'compare' && result.ok) {
    process.stdout.write('compare-output: no difference\n');
  }
  process.exitCode = result.ok ? 0 : 1;
}

function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
    let result;
    if (options.mode === 'template') {
      result = runTemplate();
    } else if (options.mode === 'require') {
      result = runRequire(options.number, options.ids);
    } else if (options.mode === 'compare') {
      result = runCompare(options.record);
    } else {
      result = runRecords();
    }
    emit(result, options.json, options.mode);
  } catch (error) {
    const json = options?.json ?? process.argv.slice(2).includes('--json');
    emit({ ok: false, error: errorMessage(error), findings: [] }, json, null);
  }
}

main();
