// Review round 1 (DT-014): the verdict of ranges.sh, run end to end against stand-ins for
// docker, pdfinfo and pdftotext (tests/review-fakes). A stand-in PDF is a text file with one
// line per page. Property: ranges.sh exits 0 only when its rows support what record 0023
// rests on: the whole and merged outputs are translations (not source text passed through),
// and a run killed during a range leaves no output PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RANGES = fileURLToPath(new URL('../ranges.sh', import.meta.url));
const FAKES = fileURLToPath(new URL('./review-fakes/', import.meta.url));

function runRanges({ translate = true, killedPdf = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'review-ranges-'));
  try {
    const bin = join(dir, 'bin');
    const fixtures = join(dir, 'fixtures');
    for (const d of [bin, join(dir, 'state'), fixtures, join(dir, 'out'), join(dir, 'samples'), join(dir, 'work')]) mkdirSync(d);
    for (const name of ['docker', 'pdfinfo', 'pdftotext']) {
      copyFileSync(join(FAKES, name), join(bin, name));
      chmodSync(join(bin, name), 0o755);
    }
    writeFileSync(join(fixtures, 'paper.pdf'), Array.from({ length: 9 }, (_, i) => `Page ${i + 1} source`).join('\n') + '\n');
    const r = spawnSync('bash', [RANGES], {
      encoding: 'utf8',
      timeout: 120000,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        LC_ALL: 'C.UTF-8',
        FAKE_STATE: join(dir, 'state'),
        FAKE_TRANSLATE: translate ? '1' : '0',
        FAKE_WORD: '\u0441\u0442\u043e\u0440\u0456\u043d\u043a\u0430',
        FAKE_KILLED_PDF: killedPdf ? '1' : '0',
        PROBE_FIXTURES: fixtures,
        PROBE_OUT: join(dir, 'out'),
        PROBE_SAMPLES: join(dir, 'samples'),
        PROBE_WORK: join(dir, 'work'),
        PROBE_MODELS_VOLUME: 'fake-models',
        PROBE_SKIP_LOAD_WAIT: '1',
      },
    });
    let rows = '';
    try { rows = readFileSync(join(dir, 'out', 'ranges.txt'), 'utf8'); } catch { rows = ''; }
    return { status: r.status, rows, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('review: ranges.sh passes when whole and merged are the same translation (harness control)', () => {
  const r = runRanges();
  assert.match(r.rows, /^pages: whole=9 merged=9 match=yes$/m, r.stderr);
  assert.match(r.rows, /^text_differing_pages=0$/m, r.stderr);
  assert.equal(r.status, 0, r.stderr);
});

test('review: ranges.sh fails when nothing was translated and whole equals merged source text', () => {
  const r = runRanges({ translate: false });
  assert.match(r.rows, /^pages: whole=9 merged=9 match=yes$/m, r.stderr);
  assert.notEqual(r.status, 0, 'untranslated whole and merged outputs must not be a green "9 of 9 pages matched"');
});

test('review: ranges.sh fails when the run killed during a range leaves an output PDF', () => {
  const r = runRanges({ killedPdf: true });
  assert.match(r.rows, /^killed: output_pdfs=1$/m, r.stderr);
  assert.notEqual(r.status, 0, 'record 0023 rests on "a killed run leaves no output"; a rerun that contradicts it must not exit 0');
});
