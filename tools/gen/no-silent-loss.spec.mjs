import { test, expect } from '@jest/globals';
import { MARKER, cleanup, gen, git, read, repoRoot, tmpRepo } from './testkit.mjs';
import { KINDS, headings } from './fragments.mjs';

// Every fixture is written when the test runs, so no committed file under tools/gen holds the marker.

function run(files, fn) {
  const dir = tmpRepo(files);
  try {
    return fn(dir);
  } finally {
    cleanup(dir);
  }
}

/** Every marked line of a first fragment, with the heading above it and the level-two section it is in. */
function markedLines(text) {
  const hs = headings(text);
  const out = [];
  let pos = 0;
  for (const line of text.split('\n')) {
    if (line.includes(MARKER)) {
      const above = hs.filter((h) => h.start < pos);
      const heading = above[above.length - 1];
      const section = [...above].reverse().find((h) => h.level === 2);
      out.push({ line, heading: heading?.text ?? null, section: section?.text ?? null });
    }
    pos += line.length + 1;
  }
  return out;
}

test.each(KINDS.map((kind) => [kind.rootFile, kind]))(
  'every marked paragraph of the first fragment of %s can be replaced by a fragment of its own',
  (rootFile, kind) => {
    const base = read(repoRoot, `${kind.dir}/000-initial.md`);
    const marked = markedLines(base);
    expect(marked.length).toBeGreaterThan(0);
    const failures = [];
    for (const [i, { line, heading, section }] of marked.entries()) {
      const replacement = `Replacement number ${i}.`;
      const fragment = [
        `section: ${section ?? heading}`,
        `replaces: ${heading}`,
        `marker: ${line}`,
        '',
        replacement,
        '',
      ];
      const outcome = run(
        {
          [kind.rootFile]: base,
          [`${kind.dir}/000-initial.md`]: base,
          [`${kind.dir}/DT-900.md`]: fragment.join('\n'),
        },
        (dir) => {
          const res = gen('docs.mjs', dir);
          const text = res.status === 0 ? read(dir, kind.rootFile) : '';
          const kept = new Set(text.split('\n'));
          const lost = base.split('\n').filter((l) => l !== '' && l !== line && !kept.has(l));
          return {
            status: res.status,
            err: res.err.trim(),
            replaced: text.includes(replacement) && !text.includes(line) && lost.length === 0,
          };
        },
      );
      if (outcome.status !== 0 || !outcome.replaced)
        failures.push({ line: line.slice(0, 80), heading, section, ...outcome });
    }
    expect(failures).toEqual([]);
  },
);

test('a fragment appended to a section with subsections is not read as part of the last subsection', () => {
  const base = [
    '# Decisions',
    '',
    '## Trade-offs taken knowingly',
    '',
    '### Another ticket chose an engine',
    '',
    'Text of that choice.',
    '',
    '## Numbers',
    '',
    'None yet.',
    '',
  ].join('\n');
  const paragraph = 'A plain paragraph of a later ticket with no heading of its own.';
  run(
    {
      'DECISIONS.md': base,
      'docs/decisions/000-initial.md': base,
      'docs/decisions/DT-901.md': `section: Trade-offs taken knowingly\n\n${paragraph}\n`,
    },
    (dir) => {
      const res = gen('docs.mjs', dir);
      if (res.status !== 0) {
        // Refusing the fragment and naming it keeps the record from being misattributed.
        expect(res.err).toContain('docs/decisions/DT-901.md');
        return;
      }
      const text = read(dir, 'DECISIONS.md');
      const at = text.indexOf(paragraph);
      expect(at).toBeGreaterThan(-1);
      const above = headings(text).filter((h) => h.start < at);
      expect(above[above.length - 1].text).toBe('Trade-offs taken knowingly');
    },
  );
});

test('a hand edit of a root document is not discarded without a word by a generation run', () => {
  const base = ['# Decisions', '', '## Who this is for', '', 'Owners of documents.', ''].join('\n');
  const handLine = 'A sentence the owner added to the root file by hand.';
  const edited = base.replace('Owners of documents.', `Owners of documents.\n\n${handLine}`);
  run({ 'DECISIONS.md': edited, 'docs/decisions/000-initial.md': base }, (dir) => {
    const res = gen('docs.mjs', dir);
    const kept = read(dir, 'DECISIONS.md').includes(handLine);
    expect(kept || (res.status !== 0 && res.err.includes('DECISIONS.md'))).toBe(true);
  });
});

test('a module file one folder deeper than the convention fails generation and is named', () => {
  run(
    {
      'apps/api/src/health/health.module.ts': 'export class HealthModule {}\n',
      'apps/api/src/billing/invoices/invoices.module.ts': 'export class InvoicesModule {}\n',
    },
    (dir) => {
      const res = gen('barrels.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('apps/api/src/billing/invoices/invoices.module.ts');
    },
  );
});

test('every committed barrel is imported by the code that runs, outside the generated folders', () => {
  const tracked = git(repoRoot, 'ls-files', '--', 'apps', 'packages').split('\n').filter(Boolean);
  const barrels = tracked.filter((p) => p.split('/').includes('generated') && p.endsWith('.ts'));
  expect(barrels.length).toBeGreaterThan(0);
  const sources = tracked.filter(
    (p) =>
      /\.(ts|tsx)$/.test(p) &&
      !p.split('/').includes('generated') &&
      !/\.(test|spec)\.tsx?$/.test(p) &&
      !p.includes('/__tests__/'),
  );
  const unread = barrels.filter((barrel) => {
    const stem = barrel.replace(/\.ts$/, '').split('/').slice(-2).join('/');
    return !sources.some((src) => read(repoRoot, src).includes(stem));
  });
  expect(unread).toEqual([]);
});

test('a catalogue file whose codes the generator cannot read fails generation instead of giving an empty table', () => {
  run(
    {
      'packages/shared-types/src/errors/upload.ts': [
        'export const uploadErrors = {',
        "  'unsupported-type': { status: 415 },",
        '  FILE_TOO_LARGE: { status: 413 },',
        '};',
        '',
      ].join('\n'),
      'packages/shared-types/src/errors/scan.ts': [
        'export const scanErrors = {',
        "  scan_failed: 'The file could not be scanned',",
        '};',
        '',
      ].join('\n'),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('packages/shared-types/src/errors/upload.ts');
      expect(res.err).toContain('packages/shared-types/src/errors/scan.ts');
    },
  );
});

test('the comment at the top of a slice file reaches .env.example in either comment form', () => {
  run(
    {
      'packages/config/src/slices/limits.ts': [
        '/**',
        ' * Limits of a job. Derived values have no variable.',
        ' */',
        'export const limitsSlice = {',
        "  PAGE_CEILING: { comment: 'Page ceiling, in pages.', parse: (raw: string) => Number(raw), local: '400' },",
        '};',
        '',
      ].join('\n'),
    },
    (dir) => {
      const res = gen('env-example.mjs', dir);
      expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
      expect(read(dir, '.env.example')).toContain(
        'Limits of a job. Derived values have no variable.',
      );
    },
  );
});
