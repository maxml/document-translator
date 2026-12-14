import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  comparePages,
  comparisonExitCode,
  formatComparison,
} from '../helpers/compare-pdfs.mjs';

const HELPER = fileURLToPath(new URL('../helpers/compare-pdfs.mjs', import.meta.url));
const NEIGHBOUR_A = ['alpha one', 'beta two', 'gamma three'];
const NEIGHBOUR_B = ['alpha one', 'beta TWO', 'gamma three'];

function lastLine(text) {
  const lines = text.trimEnd().split('\n');
  return lines[lines.length - 1];
}

// Build a minimal valid PDF. pages is an array of pages, each an array of lines.
function buildPdf(pages) {
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const kids = pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ');
  objs[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((lines, i) => {
    const stream = lines
      .map((t, k) => `BT /F1 12 Tf 72 ${720 - 20 * k} Td (${t}) Tj ET`)
      .join('\n');
    objs[4 + 2 * i] =
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`;
    objs[5 + 2 * i] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xrefAt = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Write both PDFs, run the helper command line, clean up. If pagesB is null,
// the second path points to a file that does not exist.
function runCli(pagesA, pagesB) {
  const dir = mkdtempSync(join(tmpdir(), 'ranges-verdict-'));
  try {
    const fileA = join(dir, 'A.pdf');
    const fileB = join(dir, 'B.pdf');
    writeFileSync(fileA, buildPdf(pagesA));
    if (pagesB !== null) writeFileSync(fileB, buildPdf(pagesB));
    return spawnSync(process.execPath, [HELPER, 'whole', fileA, 'merged', fileB], {
      encoding: 'utf8',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const THREE = [['alpha one'], ['beta two'], ['gamma three']];

test('comparisonExitCode is 0 for equal pages', () => {
  assert.equal(comparisonExitCode(comparePages(NEIGHBOUR_A, [...NEIGHBOUR_A])), 0);
});

test('comparisonExitCode is 1 when one page text changed', () => {
  assert.equal(comparisonExitCode(comparePages(NEIGHBOUR_A, NEIGHBOUR_B)), 1);
});

test('comparisonExitCode ignores whitespace and line breaks', () => {
  assert.equal(comparisonExitCode(comparePages(['alpha\none'], ['alpha one'])), 0);
});

test('comparisonExitCode is 1 on page count mismatch', () => {
  assert.equal(comparisonExitCode(comparePages(NEIGHBOUR_A, NEIGHBOUR_A.slice(0, 2))), 1);
});

test('formatComparison ends with text_differing_pages', () => {
  const diff = formatComparison('whole', 'merged', comparePages(NEIGHBOUR_A, NEIGHBOUR_B));
  assert.equal(lastLine(diff), 'text_differing_pages=1');
  const same = formatComparison('whole', 'merged', comparePages(NEIGHBOUR_A, [...NEIGHBOUR_A]));
  assert.equal(lastLine(same), 'text_differing_pages=0');
  const missing = formatComparison('whole', 'merged', comparePages(NEIGHBOUR_A, NEIGHBOUR_A.slice(0, 2)));
  assert.equal(lastLine(missing), 'text_differing_pages=1');
});

test('cli: same three pages exit 0', () => {
  const r = runCli(THREE, THREE);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.includes('pages: whole=3 merged=3 match=yes'));
  assert.ok(r.stdout.includes('text_differing_pages=0'));
});

test('cli: same page count but one page differs exits 1', () => {
  const changed = [['alpha one'], ['beta TWO changed'], ['gamma three']];
  const r = runCli(THREE, changed);
  assert.equal(r.status, 1);
  assert.ok(r.stdout.includes('match=yes'));
  assert.ok(r.stdout.includes('page 2: differs'));
  assert.ok(r.stdout.includes('text_differing_pages=1'));
});

test('cli: different line wrapping still exits 0', () => {
  const wrapped = [['alpha', 'one'], ['beta two'], ['gamma three']];
  const r = runCli(wrapped, THREE);
  assert.equal(r.status, 0);
});

test('cli: three pages against two pages exits 1', () => {
  const r = runCli(THREE, THREE.slice(0, 2));
  assert.equal(r.status, 1);
  assert.ok(r.stdout.includes('match=NO'));
});

test('cli: a path that does not exist exits 2', () => {
  const r = runCli(THREE, null);
  assert.equal(r.status, 2);
});
