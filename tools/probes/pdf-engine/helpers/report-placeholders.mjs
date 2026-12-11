#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const placeholderPattern = /\{v\d+\}/g;
const languageNames = new Set([
  'English', 'Deutsch', 'Fran\u00e7ais', 'Espa\u00f1ol',
  'Italiano', 'Portugu\u00eas', 'Polski', '\u0423\u043a\u0440\u0430\u0457\u043d\u0441\u044c\u043a\u0430',
]);

export function isLanguageList(answer) {
  const items = String(answer).trim().split(',').map((item) =>
    item.trim().replace(/[. ]+$/g, ''),
  );
  return items.length >= 3 && items.every((item) => languageNames.has(item));
}

function withoutPlaceholders(text) {
  return String(text).replace(placeholderPattern, ' ');
}

export function rawNumbers(text) {
  return withoutPlaceholders(text).match(/\d+(?:[.,]\d+)*%?/g) ?? [];
}

export function canonicalNumbers(text) {
  const pattern = /\d{1,3}(?:[ \u00a0,]\d{3})+(?:[.,]\d+)?%?|\d+(?:[.,]\d+)*%?/g;
  const tokens = withoutPlaceholders(text).match(pattern) ?? [];
  return tokens.map((token) => {
    const grouped = token.match(/^(\d{1,3}(?:[ \u00a0,]\d{3})+)(?:([.,])(\d+))?(%?)$/);
    if (!grouped) return token.replace(',', '.');
    return grouped[1].replace(/[ \u00a0,]/g, '') +
      (grouped[3] ? `.${grouped[3]}` : '') + grouped[4];
  });
}

function matches(text, pattern) {
  return String(text).match(pattern) ?? [];
}

function countItems(items) {
  const counts = new Map();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

function sameSorted(left, right) {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

export function analyze(records) {
  const result = {
    requests: records.length,
    withPlaceholders: 0,
    occurrences: 0,
    intact: 0,
    broken: 0,
    occurrencesBack: 0,
    shapes: {},
    garbage: [],
    numbers: { requests: 0, strict: 0, normalised: 0 },
    rows: [],
  };
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    const src = String(record.src ?? '');
    const out = String(record.out ?? '');
    const sent = matches(src, placeholderPattern);
    const returned = matches(out, placeholderPattern);
    const srcNumbers = rawNumbers(src);
    const outNumbers = rawNumbers(out);
    const garbage = isLanguageList(out);
    if (sent.length) {
      result.withPlaceholders++;
      result.occurrences += sent.length;
      const sentCounts = countItems(sent);
      const returnedCounts = countItems(returned);
      const intact = sentCounts.size === returnedCounts.size &&
        [...sentCounts].every(([item, count]) => returnedCounts.get(item) === count);
      if (intact) result.intact++;
      for (const [item, count] of sentCounts) {
        result.occurrencesBack += Math.min(count, returnedCounts.get(item) ?? 0);
      }
    }
    for (const shape of matches(src, /\{[^}\s]{1,16}\}|<[^>\s]{1,16}>|\[[^\]\s]{1,12}\]/g)) {
      const key = shape.replace(/\d+/g, 'N');
      result.shapes[key] = (result.shapes[key] ?? 0) + 1;
    }
    if (garbage) result.garbage.push({ src, out });
    if (srcNumbers.length || outNumbers.length) {
      result.numbers.requests++;
      if (!sameSorted(srcNumbers, outNumbers)) result.numbers.strict++;
      if (!sameSorted(canonicalNumbers(src), canonicalNumbers(out))) {
        result.numbers.normalised++;
      }
    }
    result.rows.push({
      index: index + 1,
      sentPlaceholders: sent,
      returnedPlaceholders: returned,
      srcNumbers,
      outNumbers,
      garbage,
    });
  }
  result.broken = result.withPlaceholders - result.intact;
  return result;
}

function ascii(text) {
  return String(text).replace(/[^\x00-\x7f]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export function formatSummary(a) {
  const shapes = Object.keys(a.shapes).sort()
    .map((shape) => `${ascii(shape)}:${a.shapes[shape]}`).join(',') || 'none';
  const lines = [
    '[placeholder-result]',
    `requests=${a.requests}`,
    `requests_with_placeholders=${a.withPlaceholders}`,
    `placeholder_occurrences=${a.occurrences}`,
    `intact_requests=${a.intact}`,
    `broken_requests=${a.broken}`,
    `occurrences_returned=${a.occurrencesBack}`,
    `shapes=${shapes}`,
    '[garbage-answer]',
    `count=${a.garbage.length}`,
  ];
  if (a.garbage.length) {
    lines.push('answer=list of language names');
    const sources = new Map();
    for (const item of a.garbage) {
      sources.set(item.src, (sources.get(item.src) ?? 0) + 1);
    }
    for (const [src, count] of sources) {
      lines.push(`source=${ascii(JSON.stringify(src))} x${count}`);
    }
  }
  lines.push(
    '[number-mismatches]',
    `requests_with_numbers=${a.numbers.requests}`,
    `strict_mismatches=${a.numbers.strict}`,
    `normalised_mismatches=${a.numbers.normalised}`,
  );
  return `${lines.join('\n')}\n`;
}

export function formatRows(a) {
  return a.rows.filter((row) =>
    row.sentPlaceholders.length || row.srcNumbers.length ||
    row.outNumbers.length || row.garbage,
  ).map((row) => {
    const sent = row.sentPlaceholders.join(',') || 'none';
    const returned = row.returnedPlaceholders.join(',') || 'none';
    const srcNumbers = row.srcNumbers.join(' ') || 'none';
    const outNumbers = row.outNumbers.join(' ') || 'none';
    return `row ${row.index} sent=${sent} returned=${returned} numbers=${srcNumbers} -> ${outNumbers}${row.garbage ? ' garbage' : ''}`;
  }).join('\n');
}

function main() {
  const args = process.argv.slice(2);
  let rowsFile;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--rows') rowsFile = args[++i];
    else files.push(args[i]);
  }
  const records = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      try {
        records.push(JSON.parse(lines[i]));
      } catch (error) {
        console.error(`Invalid JSON in ${file} at line ${i + 1}: ${error.message}`);
        process.exitCode = 2;
        return;
      }
    }
  }
  const result = analyze(records);
  process.stdout.write(formatSummary(result));
  if (rowsFile) writeFileSync(rowsFile, formatRows(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();