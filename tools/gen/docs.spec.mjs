import { test, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { lostLines } from './fragments.mjs';
import { MARKER, cleanup, gen, git, read, repoRoot, tmpRepo, write } from './testkit.mjs';

// Every fixture is written when the test runs, so no committed file under tools/gen holds the marker.
const BASE = [
  '# Decisions',
  '',
  'Intro line.',
  '',
  '## Who this is for',
  '',
  'A line with trailing spaces.  ',
  '\tA tab line.',
  '',
  '## Trade-offs taken knowingly',
  '',
  '### A choice',
  '',
  'Text of the choice.',
  '',
  '## What was cut or left outside',
  '',
  '- an item',
  '',
  '## Numbers',
  '',
  '### Cost per document',
  '',
  `Not measured yet. ${MARKER}: model cost per document.`,
  '',
  '### p95 latency',
  '',
  `Not measured yet. ${MARKER}: p95 of the job time.`,
  '',
  '## Risks that remain',
  '',
  `${MARKER}: the risks.`,
  '',
  '## Where the work stopped',
  '',
  'Stopped here.',
  '',
  '## With three more weeks',
  '',
  'More.',
  '',
].join('\n');

function project(files = {}) {
  return tmpRepo({ 'DECISIONS.md': BASE, 'docs/decisions/000-initial.md': BASE, ...files });
}

function withProject(files, fn) {
  const dir = project(files);
  try {
    return fn(dir);
  } finally {
    cleanup(dir);
  }
}

const count = (text, part) => text.split(part).length - 1;

test('a fragment lands in its declared section, in file name order within the section', () => {
  const f10 = 'section: Trade-offs taken knowingly\n\n### Ten\n\nBody ten.\n';
  const f20 = 'section: Trade-offs taken knowingly\n\n### Twenty\n\nBody twenty.\n';
  withProject({ 'docs/decisions/DT-020.md': f20, 'docs/decisions/DT-010.md': f10 }, (dir) => {
    const res = gen('docs.mjs', dir);
    expect(res.status).toBe(0);
    const expected = BASE.replace(
      '## What was cut',
      '### Ten\n\nBody ten.\n\n### Twenty\n\nBody twenty.\n\n## What was cut',
    );
    expect(read(dir, 'DECISIONS.md')).toBe(expected);
  });
});

test('a fragment of the last section is appended at the end of the file', () => {
  withProject(
    {
      'docs/decisions/DT-010.md':
        'section: With three more weeks\n\n### One thing\n\nOne more thing.\n',
    },
    (dir) => {
      expect(gen('docs.mjs', dir).status).toBe(0);
      expect(read(dir, 'DECISIONS.md')).toBe(`${BASE}\n### One thing\n\nOne more thing.\n`);
    },
  );
});

test('an appended fragment with no heading of its own fails with its path and writes nothing', () => {
  for (const section of ['Trade-offs taken knowingly', 'With three more weeks']) {
    withProject({ 'docs/decisions/DT-011.md': `section: ${section}\n\nA paragraph.\n` }, (dir) => {
      const res = gen('docs.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('docs/decisions/DT-011.md');
      expect(res.err).toContain('heading');
      expect(read(dir, 'DECISIONS.md')).toBe(BASE);
    });
  }
});

test('a replacing fragment takes the place of the first marked paragraph under its heading only', () => {
  const base = [
    '# Title',
    '',
    `Intro. ${MARKER}: title paragraph.`,
    '',
    '## Numbers',
    '',
    `First. ${MARKER}: one.`,
    '',
    'An unmarked paragraph stays.',
    '',
    `Second. ${MARKER}: two.`,
    '',
    '### Other',
    '',
    `Other. ${MARKER}: other.`,
    '',
  ].join('\n');
  const files = {
    'DECISIONS.md': base,
    'docs/decisions/000-initial.md': base,
    'docs/decisions/DT-010.md': 'section: Numbers\nreplaces: Numbers\n\nNumbers are in.\n',
    'docs/decisions/DT-011.md': 'section: Title\nreplaces: Title\n\nThe title paragraph.\n',
  };
  withProject(files, (dir) => {
    const res = gen('docs.mjs', dir);
    expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
    expect(read(dir, 'DECISIONS.md')).toBe(
      [
        '# Title',
        '',
        'The title paragraph.',
        '',
        '## Numbers',
        '',
        'Numbers are in.',
        '',
        'An unmarked paragraph stays.',
        '',
        `Second. ${MARKER}: two.`,
        '',
        '### Other',
        '',
        `Other. ${MARKER}: other.`,
        '',
      ].join('\n'),
    );
  });
});

test('a hand edit of a root document is refused after a generation, and a fragment edit is not', () => {
  const fragment = 'docs/decisions/DT-010.md';
  withProject(
    { [fragment]: 'section: Numbers\nreplaces: Cost per document\n\nFirst.\n' },
    (dir) => {
      expect(gen('docs.mjs', dir).status).toBe(0);
      // Editing a fragment and generating again is the normal flow.
      write(dir, fragment, 'section: Numbers\nreplaces: Cost per document\n\nSecond.\n');
      expect(gen('docs.mjs', dir).status).toBe(0);
      expect(read(dir, 'DECISIONS.md')).toContain('Second.');
      // A hand edit is not overwritten.
      const edited = read(dir, 'DECISIONS.md').replace('Stopped here.', 'Stopped by hand.');
      write(dir, 'DECISIONS.md', edited);
      write(dir, fragment, 'section: Numbers\nreplaces: Cost per document\n\nThird.\n');
      const res = gen('docs.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('DECISIONS.md');
      expect(res.err).toContain('fragment');
      expect(read(dir, 'DECISIONS.md')).toBe(edited);
      // The check names the file as before, and --force overwrites on purpose.
      expect(gen('docs.mjs', dir, '--check').err).toContain('DECISIONS.md');
      expect(gen('docs.mjs', dir, '--force').status).toBe(0);
      expect(read(dir, 'DECISIONS.md')).toContain('Third.');
      expect(read(dir, 'DECISIONS.md')).not.toContain('Stopped by hand.');
    },
  );
});

const TWO = [
  '# Title',
  '',
  '## Numbers',
  '',
  `First paragraph. ${MARKER}: one.`,
  '',
  'Kept paragraph.',
  '',
  `Second paragraph. ${MARKER}: two.`,
  '',
].join('\n');

function twoMarkers(fragment) {
  return {
    'DECISIONS.md': TWO,
    'docs/decisions/000-initial.md': TWO,
    'docs/decisions/DT-020.md': fragment,
  };
}

test('a replace without a marker line changes the first marked paragraph and no other line', () => {
  withProject(twoMarkers('section: Numbers\nreplaces: Numbers\n\nNew.\n'), (dir) => {
    expect(gen('docs.mjs', dir).status).toBe(0);
    const out = read(dir, 'DECISIONS.md');
    expect(out).toContain('New.');
    expect(out).not.toContain('First paragraph.');
    expect(out).toContain('Kept paragraph.');
    expect(out).toContain('Second paragraph.');
  });
});

test('a marker header picks the marked paragraph that holds its text', () => {
  const fragment = 'section: Numbers\nreplaces: Numbers\nmarker: Second paragraph\n\nNew.\n';
  withProject(twoMarkers(fragment), (dir) => {
    expect(gen('docs.mjs', dir).status).toBe(0);
    const out = read(dir, 'DECISIONS.md');
    expect(out).toContain('First paragraph.');
    expect(out).toContain('Kept paragraph.');
    expect(out).not.toContain('Second paragraph.');
    expect(out).toContain('New.');
  });
});

test.each([
  [
    'a marker text that no marked paragraph holds',
    'section: Numbers\nreplaces: Numbers\nmarker: Nowhere\n\nNew.\n',
  ],
  [
    'a marker text that two marked paragraphs hold',
    'section: Numbers\nreplaces: Numbers\nmarker: paragraph\n\nNew.\n',
  ],
  ['a marker header without replaces', 'section: Numbers\nmarker: Second\n\n### Sub\n\nNew.\n'],
])('%s fails with the fragment path and writes nothing', (_name, fragment) => {
  withProject(twoMarkers(fragment), (dir) => {
    const res = gen('docs.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('docs/decisions/DT-020.md');
    expect(read(dir, 'DECISIONS.md')).toBe(TWO);
  });
});

test('every section can take an appended fragment and a replaced marker without losing a line', () => {
  const sections = [
    'Who this is for',
    'Trade-offs taken knowingly',
    'What was cut or left outside',
    'Numbers',
    'Risks that remain',
    'Where the work stopped',
    'With three more weeks',
  ];
  const base = [
    '# Decisions',
    '',
    ...sections.flatMap((s) => [
      `## ${s}`,
      '',
      `### Sub of ${s}`,
      '',
      `Kept ${s} one.`,
      '',
      `Marked ${s}. ${MARKER}: a.`,
      '',
      `Kept ${s} two.`,
      '',
      `Marked again ${s}. ${MARKER}: b.`,
      '',
    ]),
  ].join('\n');
  const files = { 'DECISIONS.md': base, 'docs/decisions/000-initial.md': base };
  sections.forEach((s, i) => {
    files[`docs/decisions/DT-${100 + i}.md`] =
      `section: ${s}\n\n### Added to ${s}\n\nAdded ${s}.\n`;
    files[`docs/decisions/DT-${200 + i}.md`] =
      `section: ${s}\nreplaces: Sub of ${s}\nmarker: Marked again\n\nReplaced ${s}.\n`;
  });
  withProject(files, (dir) => {
    const res = gen('docs.mjs', dir);
    expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
    const out = new Set(read(dir, 'DECISIONS.md').split('\n'));
    const gone = base
      .split('\n')
      .filter((l) => l !== '' && !out.has(l))
      .filter((l) => !l.startsWith('Marked again '));
    expect(gone).toEqual([]);
    for (const s of sections)
      expect(out.has(`Added ${s}.`) && out.has(`Replaced ${s}.`)).toBe(true);
  });
});

test('lostLines names a line that the text no longer holds and counts repeated lines', () => {
  expect(lostLines(['a', 'b', 'b'], 'a\nb\n')).toEqual(['b']);
  expect(lostLines(['a', '', 'c'], 'c\na\n')).toEqual([]);
  expect(lostLines(['a'], 'a\n')).toEqual([]);
});

test('a refused hand edit stops the whole run: no other file is written', () => {
  const kinds = {
    'PROMPTS.md': '# Prompts\n\n## Setup\n\nSetup text.\n',
    'docs/prompts/000-initial.md': '# Prompts\n\n## Setup\n\nSetup text.\n',
    'docs/prompts/DT-010.md': 'section: Setup\n\n### More\n\nMore setup.\n',
  };
  withProject(kinds, (dir) => {
    write(dir, 'DECISIONS.md', `${BASE}hand\n`);
    const res = gen('docs.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(read(dir, 'PROMPTS.md')).toBe('# Prompts\n\n## Setup\n\nSetup text.\n');
  });
});

test('a replacing fragment removes the marker and keeps every other byte of the section', () => {
  const replace = 'section: Numbers\nreplaces: Cost per document\n\nCost: 0.04 dollars.\n';
  const risks = 'section: Risks that remain\nreplaces: Risks that remain\n\nThe risks are these.\n';
  withProject({ 'docs/decisions/DT-010.md': replace, 'docs/decisions/DT-011.md': risks }, (dir) => {
    expect(gen('docs.mjs', dir).status).toBe(0);
    const out = read(dir, 'DECISIONS.md');
    const expected = BASE.replace(
      `Not measured yet. ${MARKER}: model cost per document.`,
      'Cost: 0.04 dollars.',
    ).replace(`${MARKER}: the risks.`, 'The risks are these.');
    expect(out).toBe(expected);
    expect(count(out, MARKER)).toBe(count(BASE, MARKER) - 2);
  });
});

test('a section none fragment changes no root file', () => {
  withProject(
    { 'docs/decisions/DT-010.md': 'section: none\n\nNothing to record here.\n' },
    (dir) => {
      const res = gen('docs.mjs', dir);
      expect(res.status).toBe(0);
      expect(read(dir, 'DECISIONS.md')).toBe(BASE);
      expect(git(dir, 'status', '--porcelain', '--', 'DECISIONS.md')).toBe('');
    },
  );
});

test.each([
  ['a fragment with no section line', '### Only a heading\n\nText.\n', 'section'],
  ['a fragment with an unknown section', 'section: Nunbers\n\nText.\n', 'unknown section'],
  [
    'a replacement where no marked paragraph exists',
    'section: Trade-offs taken knowingly\nreplaces: A choice\n\nText.\n',
    'marker',
  ],
  [
    'a replacement under a heading that does not exist',
    'section: Numbers\nreplaces: No such heading\n\nText.\n',
    'no such heading',
  ],
  [
    'a level two heading inside a fragment',
    'section: Numbers\n\n## Another section\n\nText.\n',
    'heading',
  ],
])('%s fails generation with the path and writes nothing', (_name, text, word) => {
  withProject({ 'docs/decisions/DT-030.md': text }, (dir) => {
    const res = gen('docs.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('docs/decisions/DT-030.md');
    expect(res.err.toLowerCase()).toContain(word.toLowerCase());
    expect(read(dir, 'DECISIONS.md')).toBe(BASE);
  });
});

test('a second fragment that replaces the same marked paragraph fails with its own path', () => {
  const first = 'section: Numbers\nreplaces: Cost per document\n\nFirst.\n';
  const second = 'section: Numbers\nreplaces: Cost per document\n\nSecond.\n';
  withProject({ 'docs/decisions/DT-010.md': first, 'docs/decisions/DT-011.md': second }, (dir) => {
    const res = gen('docs.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('docs/decisions/DT-011.md');
    expect(res.err).not.toContain('docs/decisions/DT-010.md');
  });
});

test('the first run moves the root file into the first fragment without changing a byte', () => {
  const odd = 'no final newline, trailing spaces   \r\nsecond line\r\n\t\n## Heading  \nlast';
  const dir = tmpRepo({ 'PROMPTS.md': odd });
  try {
    expect(gen('docs.mjs', dir).status).toBe(0);
    expect(read(dir, 'docs/prompts/000-initial.md')).toBe(odd);
    expect(read(dir, 'PROMPTS.md')).toBe(odd);
  } finally {
    cleanup(dir);
  }
});

test('the baseline check passes on the first fragments and shows a diff when the root file moved on', () => {
  withProject({}, (dir) => {
    const same = gen('docs.mjs', dir, '--check-baseline', 'HEAD');
    expect(same.status).toBe(0);
    expect(same.out).not.toContain('@@');
    write(dir, 'DECISIONS.md', BASE.replace('Stopped here.', 'Stopped there.'));
    git(dir, 'commit', '-q', '-am', 'a sentence changed on the target branch');
    const drift = gen('docs.mjs', dir, '--check-baseline', 'HEAD');
    expect(drift.status).not.toBe(0);
    expect(drift.out).toContain('-Stopped there.');
    expect(drift.out).toContain('+Stopped here.');
    expect(gen('docs.mjs', dir, '--check-baseline', 'HEAD~1').status).toBe(0);
  });
});

test('the baseline check goes red on a trailing space that the first fragment does not hold', () => {
  withProject({}, (dir) => {
    write(dir, 'DECISIONS.md', BASE.replace('Intro line.', 'Intro line. '));
    git(dir, 'commit', '-q', '-am', 'a trailing space');
    expect(gen('docs.mjs', dir, '--check-baseline', 'HEAD').status).not.toBe(0);
  });
});

test('the baseline check fails when a root file has no first fragment', () => {
  const dir = tmpRepo({ 'DECISIONS.md': BASE });
  try {
    const res = gen('docs.mjs', dir, '--check-baseline', 'HEAD');
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('docs/decisions/000-initial.md');
  } finally {
    cleanup(dir);
  }
});

test('the check mode names a root file that was edited by hand', () => {
  withProject({}, (dir) => {
    expect(gen('docs.mjs', dir, '--check').status).toBe(0);
    write(dir, 'DECISIONS.md', `${BASE}x`);
    const res = gen('docs.mjs', dir, '--check');
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('DECISIONS.md');
  });
});

test('no file under tools/gen holds the marker', () => {
  const res = spawnSync('git', ['grep', '-n', '-F', '--untracked', MARKER, '--', 'tools/gen'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  expect(res.stdout).toBe('');
  expect(res.status).toBe(1);
});
