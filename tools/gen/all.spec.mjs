import { test, expect } from '@jest/globals';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changedPaths, cleanup, copyOfRepo, gen, git, read, repoRoot, write } from './testkit.mjs';

const FIXTURE = join(repoRoot, 'tools/gen/fixtures/code-without-message');
const ERRORS = 'packages/shared-types/src/errors';

function fixtureCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'gen-fixture-'));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

test('the command that runs every generator in check mode passes on a generated tree', () => {
  const dir = copyOfRepo();
  try {
    expect(gen('all.mjs', dir).status).toBe(0);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'generated');
    const res = gen('all.mjs', dir, '--check');
    expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
    expect(changedPaths(dir)).toEqual([]);
  } finally {
    cleanup(dir);
  }
});

test.each([
  ['DECISIONS.md', (text) => `${text}x`],
  ['PROMPTS.md', (text) => text.replace('#', '##')],
  ['.env.example', (text) => text.replace('OPENAI_API_KEY=', 'OPENAI_API_KEY=x')],
  ['docs/design/messages.json', (text) => text.replace('"codes"', '"codez"')],
  ['apps/api/src/generated/modules.ts', (text) => `${text}// edited\n`],
])('one character changed by hand in %s fails the check and names the file', (file, edit) => {
  const dir = copyOfRepo();
  try {
    write(dir, 'apps/api/src/billing/billing.module.ts', 'export class BillingModule {}\n');
    expect(gen('all.mjs', dir).status).toBe(0);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'generated');
    write(dir, file, edit(read(dir, file)));
    const res = gen('all.mjs', dir, '--check');
    expect(res.status).not.toBe(0);
    expect(res.err).toContain(file);
  } finally {
    cleanup(dir);
  }
});

test('a code of a catalogue file without an entry in its fragment fails the check on the fixture tree and names the code', () => {
  const res = gen('all.mjs', FIXTURE, '--check');
  expect(res.status).not.toBe(0);
  expect(res.err).toContain('demo_second');
});

test('the fixture tree passes once the missing entry is added and the table is generated', () => {
  const dir = fixtureCopy();
  try {
    write(
      dir,
      `${ERRORS}/demo.messages.json`,
      JSON.stringify({
        demo_first: { message: 'First.', next_step: 'Retry the first.' },
        demo_second: { message: 'Second.', next_step: 'Retry the second.' },
      }),
    );
    expect(gen('all.mjs', dir).status).toBe(0);
    const res = gen('all.mjs', dir, '--check');
    expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
    expect(read(dir, 'docs/design/messages.json')).toContain('demo_second');
  } finally {
    cleanup(dir);
  }
});

test('a draft entry does not satisfy a code whose catalogue file exists', () => {
  const dir = fixtureCopy();
  try {
    write(
      dir,
      'docs/design/messages.draft.json',
      JSON.stringify({ demo_second: { message: 'Draft.', next_step: 'Wait.' } }),
    );
    const res = gen('all.mjs', dir, '--check');
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('demo_second');
  } finally {
    cleanup(dir);
  }
});

test('a fragment that names a code its catalogue file does not define fails the check', () => {
  const dir = fixtureCopy();
  try {
    write(
      dir,
      `${ERRORS}/demo.messages.json`,
      JSON.stringify({
        demo_first: { message: 'First.', next_step: 'Retry.' },
        demo_second: { message: 'Second.', next_step: 'Retry.' },
        demo_third: { message: 'Third.', next_step: 'Retry.' },
      }),
    );
    const res = gen('all.mjs', dir, '--check');
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('demo_third');
  } finally {
    cleanup(dir);
  }
});

test('an error of one generator does not hide the errors of the others', () => {
  const dir = fixtureCopy();
  try {
    write(dir, 'apps/worker/src/a/startup.ts', 'export const other = 1;\n');
    const res = gen('all.mjs', dir, '--check');
    expect(res.err).toContain('demo_second');
    expect(res.err).toContain('apps/worker/src/a/startup.ts');
  } finally {
    cleanup(dir);
  }
});
