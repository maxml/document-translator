#!/usr/bin/env node
// Compare two PDFs page by page using their extracted text.
// Usage: node compare-pdfs.mjs NAME_A FILE_A NAME_B FILE_B
// Exit codes: 0 page counts match and the normalised text of every page matches, 1 otherwise, 2 usage/read error.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function normalise(text) {
  return String(text).replace(/\s+/g, ' ').trim();
}

export function similarity(a, b) {
  if (a === b) return 1;
  let s = a;
  let t = b;
  if (s.length > t.length) [s, t] = [t, s];
  if (s.length === 0) return 0;
  let prev = Array.from({ length: s.length + 1 }, (_, i) => i);
  let cur = new Array(s.length + 1).fill(0);
  for (let j = 1; j <= t.length; j++) {
    cur[0] = j;
    const tc = t.charCodeAt(j - 1);
    for (let i = 1; i <= s.length; i++) {
      const cost = s.charCodeAt(i - 1) === tc ? 0 : 1;
      cur[i] = Math.min(prev[i] + 1, cur[i - 1] + 1, prev[i - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return 1 - prev[s.length] / t.length;
}

export function comparePages(pagesA, pagesB) {
  const count = Math.max(pagesA.length, pagesB.length);
  const pages = [];
  for (let i = 0; i < count; i++) {
    const x = pagesA[i] ?? '';
    const y = pagesB[i] ?? '';
    const nx = normalise(x);
    const ny = normalise(y);
    pages.push({
      page: i + 1,
      identical: x === y,
      normalisedEqual: nx === ny,
      ratio: similarity(nx, ny),
    });
  }
  return {
    pagesA: pagesA.length,
    pagesB: pagesB.length,
    pageCountMatch: pagesA.length === pagesB.length,
    pages,
  };
}

export function formatComparison(nameA, nameB, comparison) {
  const c = comparison;
  const common = Math.min(c.pagesA, c.pagesB);
  const lines = [
    `pages: ${nameA}=${c.pagesA} ${nameB}=${c.pagesB} match=${c.pageCountMatch ? 'yes' : 'NO'}`,
  ];
  let same = 0;
  let differing = 0;
  for (const p of c.pages) {
    const present = p.page <= common;
    if (present && p.identical) {
      same++;
      lines.push(`page ${p.page}: identical`);
    } else if (present && p.normalisedEqual) {
      differing++;
      lines.push(`page ${p.page}: same_text_other_layout`);
    } else {
      differing++;
      lines.push(`page ${p.page}: differs ratio=${p.ratio.toFixed(4)}`);
    }
  }
  lines.push(`identical_pages=${same} differing_pages=${differing}`);
  const textDiffering = c.pages.filter((p) => p.page > common || !p.normalisedEqual).length;
  lines.push(`text_differing_pages=${textDiffering}`);
  return lines.join('\n') + '\n';
}

export function comparisonExitCode(c) {
  return c.pageCountMatch && c.pages.every((p) => p.normalisedEqual) ? 0 : 1;
}

function run(tool, args) {
  try {
    return execFileSync(tool, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    const detail = e && e.stderr ? String(e.stderr).trim() : '';
    throw new Error(detail || (e && e.message) || `${tool} failed`);
  }
}

export function pdfPages(path) {
  const info = run('pdfinfo', [path]);
  const m = /^Pages:\s+(\d+)/m.exec(info);
  if (!m) throw new Error(`pdfinfo gave no page count for ${path}`);
  const count = Number(m[1]);
  const pages = [];
  for (let n = 1; n <= count; n++) {
    pages.push(run('pdftotext', ['-f', String(n), '-l', String(n), '-layout', path, '-']));
  }
  return pages;
}

function main(argv) {
  if (argv.length !== 4) {
    process.stderr.write('usage: compare-pdfs.mjs NAME_A FILE_A NAME_B FILE_B\n');
    return 2;
  }
  const [nameA, fileA, nameB, fileB] = argv;
  let comparison;
  try {
    comparison = comparePages(pdfPages(fileA), pdfPages(fileB));
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(formatComparison(nameA, nameB, comparison));
  return comparisonExitCode(comparison);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
