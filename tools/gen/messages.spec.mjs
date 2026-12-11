import { test, expect } from '@jest/globals';
import { cleanup, gen, read, tmpRepo } from './testkit.mjs';

const ERRORS = 'packages/shared-types/src/errors';
const TABLE = 'docs/design/messages.json';
const entry = (message) => ({ message, next_step: `${message} Next step.` });
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const catalogue = (...codes) =>
  `export const errors = {\n${codes.map((c) => `  ${c}: { status: 400 },`).join('\n')}\n};\n`;

function run(files, fn) {
  const dir = tmpRepo(files);
  try {
    return fn(dir);
  } finally {
    cleanup(dir);
  }
}

test('a fragment entry replaces the draft entry for the same code, and the origin is marked', () => {
  run(
    {
      [`${ERRORS}/auth.ts`]: catalogue('auth_expired'),
      [`${ERRORS}/auth.messages.json`]: json({ auth_expired: entry('From the fragment.') }),
      'docs/design/messages.draft.json': json({
        auth_expired: entry('From the draft.'),
        screen_only: entry('Draft only.'),
      }),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).toBe(0);
      const table = JSON.parse(read(dir, TABLE));
      expect(table.codes.auth_expired).toEqual({
        message: 'From the fragment.',
        next_step: 'From the fragment. Next step.',
        origin: 'fragment',
        source: `${ERRORS}/auth.messages.json`,
      });
      expect(table.codes.screen_only).toEqual({
        message: 'Draft only.',
        next_step: 'Draft only. Next step.',
        origin: 'draft',
        source: 'docs/design/messages.draft.json',
      });
      expect(Object.keys(table.codes)).toEqual(['auth_expired', 'screen_only']);
    },
  );
});

test('the output is byte stable and does not depend on the order of the entries in the inputs', () => {
  const a = { b_code: entry('B.'), a_code: entry('A.') };
  const b = { a_code: entry('A.'), b_code: entry('B.') };
  const files = (messages) => ({
    [`${ERRORS}/x.ts`]: catalogue('a_code', 'b_code'),
    [`${ERRORS}/x.messages.json`]: json(messages),
  });
  const first = run(files(a), (dir) => (gen('messages.mjs', dir), read(dir, TABLE)));
  const second = run(
    files(b),
    (dir) => (gen('messages.mjs', dir), gen('messages.mjs', dir), read(dir, TABLE)),
  );
  expect(second).toBe(first);
});

test('a code of an existing catalogue file with no entry in its fragment fails and names the code, a draft entry does not help', () => {
  run(
    {
      [`${ERRORS}/auth.ts`]: catalogue('auth_expired', 'auth_blocked'),
      [`${ERRORS}/auth.messages.json`]: json({ auth_expired: entry('Expired.') }),
      'docs/design/messages.draft.json': json({ auth_blocked: entry('Blocked, from the draft.') }),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('auth_blocked');
      expect(res.err).not.toContain('auth_expired');
    },
  );
});

test('a catalogue file with no fragment at all fails for each of its codes', () => {
  run({ [`${ERRORS}/auth.ts`]: catalogue('auth_expired') }, (dir) => {
    const res = gen('messages.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('auth_expired');
  });
});

test('a fragment that names a code its catalogue file does not define fails and names the code', () => {
  run(
    {
      [`${ERRORS}/auth.ts`]: catalogue('auth_expired'),
      [`${ERRORS}/auth.messages.json`]: json({
        auth_expired: entry('Expired.'),
        auth_ghost: entry('Ghost.'),
      }),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('auth_ghost');
    },
  );
});

test('a fragment without a catalogue file, an empty message and a code declared twice fail', () => {
  run({ [`${ERRORS}/orphan.messages.json`]: json({ orphan_code: entry('Orphan.') }) }, (dir) => {
    const res = gen('messages.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('orphan.messages.json');
  });
  run(
    {
      [`${ERRORS}/auth.ts`]: catalogue('auth_expired'),
      [`${ERRORS}/auth.messages.json`]: json({
        auth_expired: { message: '', next_step: 'Do it.' },
      }),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('auth_expired');
    },
  );
  run(
    {
      [`${ERRORS}/one.ts`]: catalogue('shared_code'),
      [`${ERRORS}/one.messages.json`]: json({ shared_code: entry('One.') }),
      [`${ERRORS}/two.ts`]: catalogue('shared_code'),
      [`${ERRORS}/two.messages.json`]: json({ shared_code: entry('Two.') }),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain('shared_code');
      expect(res.err).toContain('one.ts');
      expect(res.err).toContain('two.ts');
    },
  );
});

test.each([
  ['a code with a dash', "export const e = { 'bad-code': { status: 400 } };\n", 'bad-code'],
  ['a code in capitals', 'export const e = { BAD_CODE: { status: 400 } };\n', 'BAD_CODE'],
  [
    'a code that starts with a digit',
    "export const e = { '4xx_code': { status: 400 } };\n",
    '4xx_code',
  ],
  [
    'an array element whose code has the wrong shape',
    "export const e = [{ code: 'Bad Code' }];\n",
    'Bad Code',
  ],
  ['an array element with no code', 'export const e = [{ status: 400 }];\n', 'export "e"'],
  ['a code whose value is text', "export const e = { good_code: 'text' };\n", 'good_code'],
  ['a code whose value is a number', 'export const e = { good_code: 400 };\n', 'good_code'],
])(
  'a catalogue with %s fails generation and names the file and the code',
  (_name, source, word) => {
    // A message for the code keeps a missing message from being the reason for the failure.
    const fragment = source.includes('good_code')
      ? { [`${ERRORS}/bad.messages.json`]: json({ good_code: entry('Good.') }) }
      : {};
    run({ [`${ERRORS}/bad.ts`]: source, ...fragment }, (dir) => {
      const res = gen('messages.mjs', dir);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain(`${ERRORS}/bad.ts`);
      expect(res.err).toContain(word);
    });
  },
);

test('exports that are not code tables are ignored when the file declares codes elsewhere', () => {
  const source = `${catalogue('real_code')}export const LIMIT = 5;\nexport const name = 'x';\nexport function f() {}\nexport const none = {};\n`;
  run(
    {
      [`${ERRORS}/plain.ts`]: source,
      [`${ERRORS}/plain.messages.json`]: json({ real_code: entry('Real.') }),
    },
    (dir) => {
      expect(gen('messages.mjs', dir).status).toBe(0);
    },
  );
});

test('a catalogue file from which no code is read fails generation and is named', () => {
  const source = 'export const LIMIT = 5;\nexport function f() {}\nexport const none = {};\n';
  run({ [`${ERRORS}/plain.ts`]: source }, (dir) => {
    const res = gen('messages.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain(`${ERRORS}/plain.ts`);
  });
});

test('codes as an array of strings and as error classes with a static code are read', () => {
  const source = [
    "export const scanCodes = ['scan_failed', 'scan_timeout'] as const;",
    "export class FileTooLarge extends Error {\n  static code = 'file_too_large';\n}",
    '',
  ].join('\n');
  run(
    {
      [`${ERRORS}/scan.ts`]: source,
      [`${ERRORS}/scan.messages.json`]: json({
        scan_failed: entry('Failed.'),
        scan_timeout: entry('Timed out.'),
        file_too_large: entry('Too large.'),
      }),
    },
    (dir) => {
      const res = gen('messages.mjs', dir);
      expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
      expect(Object.keys(JSON.parse(read(dir, TABLE)).codes).sort()).toEqual([
        'file_too_large',
        'scan_failed',
        'scan_timeout',
      ]);
    },
  );
});

test.each([
  [
    'an array of strings with a bad code',
    "export const c = ['scan_failed', 'Bad-Code'];\n",
    'Bad-Code',
  ],
  [
    'a class whose static code has a bad shape',
    "export class E extends Error {\n  static code = 'Bad Code';\n}\n",
    'Bad Code',
  ],
])('%s fails generation naming the file and the code', (_name, source, word) => {
  run({ [`${ERRORS}/bad.ts`]: source }, (dir) => {
    const res = gen('messages.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain(`${ERRORS}/bad.ts`);
    expect(res.err).toContain(word);
  });
});

test('with no catalogue file and no draft the table is empty and the check passes after generation', () => {
  run({}, (dir) => {
    expect(gen('messages.mjs', dir).status).toBe(0);
    expect(JSON.parse(read(dir, TABLE)).codes).toEqual({});
    expect(gen('messages.mjs', dir, '--check').status).toBe(0);
  });
});
