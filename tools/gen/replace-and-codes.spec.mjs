import { test, expect } from '@jest/globals';
import { MARKER, cleanup, gen, read, repoRoot, tmpRepo } from './testkit.mjs';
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

/** Headings of a first fragment that have a marked line directly under them, with their section. */
function markedHeadings(text) {
  const hs = headings(text);
  const out = new Map();
  let pos = 0;
  for (const line of text.split('\n')) {
    if (line.includes(MARKER)) {
      const above = hs.filter((h) => h.start < pos);
      const heading = above[above.length - 1];
      const section = [...above].reverse().find((h) => h.level === 2) ?? heading;
      out.set(heading.text, section.text);
    }
    pos += line.length + 1;
  }
  return [...out];
}

test.each(KINDS.map((kind) => [kind.rootFile, kind]))(
  'a replacing fragment in %s removes the one paragraph it replaces and no other line of the owner',
  (rootFile, kind) => {
    const base = read(repoRoot, `${kind.dir}/000-initial.md`);
    const lost = [];
    for (const [heading, section] of markedHeadings(base)) {
      const fragment = `section: ${section}\nreplaces: ${heading}\n\nThe replacement.\n`;
      run(
        {
          [kind.rootFile]: base,
          [`${kind.dir}/000-initial.md`]: base,
          [`${kind.dir}/DT-900.md`]: fragment,
        },
        (dir) => {
          const res = gen('docs.mjs', dir);
          expect({ heading, status: res.status, err: res.err }).toEqual({
            heading,
            status: 0,
            err: '',
          });
          const out = new Set(read(dir, kind.rootFile).split('\n'));
          const missing = base.split('\n').filter((line) => line !== '' && !out.has(line));
          if (missing.length > 1)
            lost.push({ heading, missing: missing.map((l) => l.slice(0, 70)) });
        },
      );
    }
    expect(lost).toEqual([]);
  },
);

test.each([
  [
    'an array of code strings',
    "export const scanCodes = ['scan_failed', 'scan_timeout'] as const;\n",
  ],
  [
    'error classes that carry their code',
    "export class ScanFailed extends Error {\n  static code = 'scan_failed';\n}\n",
  ],
])(
  'a catalogue file that declares its codes as %s is not read as a domain without codes',
  (_, source) => {
    run({ 'packages/shared-types/src/errors/scan.ts': source }, (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('packages/shared-types/src/errors/scan.ts');
    });
  },
);
