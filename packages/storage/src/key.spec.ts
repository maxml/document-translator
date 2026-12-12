const keys = () => require('./key');
const errors = () => require('./errors');

const H32 = 'abcdef0123456789abcdef0123456789';
const CODE = 'invalid_storage_key';
const KINDS = ['new StorageKey', 'storageKey'];
const HEX = '0123456789abcdef'.split('');
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).concat(['\0', '\n', '/', '\\']);

const attempt = (kind: string, value: unknown) => {
  const m = keys();
  const out: { threw: boolean; error?: any; result?: any } = { threw: false };
  try {
    out.result = kind === 'storageKey' ? m.storageKey(value) : new m.StorageKey(value);
  } catch (error) {
    out.threw = true;
    out.error = error;
  }
  return out;
};

const expectRefused = (kind: string, value: unknown) => {
  const out = attempt(kind, value);
  expect(out.threw).toBe(true);
  expect(out.error.code).toBe(CODE);
  expect(out.error instanceof errors().StorageError).toBe(true);
  expect(out.result).toBeUndefined();
};

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (rand: () => number, chars: string[]) => chars[Math.floor(rand() * chars.length)];
const both = (rows: Array<[string, unknown]>) =>
  rows.flatMap(([name, value]) => KINDS.map((kind) => [`${kind}: ${name}`, kind, value]));

const refused: Array<[string, string]> = [
  ['empty string', ''],
  ['two dots', '..'],
  ['parent segment before a full id', '../' + H32],
  ['path separator in the middle', H32.slice(0, 16) + '/' + H32.slice(0, 15)],
  ['backslash in the middle', H32.slice(0, 10) + '\\' + H32.slice(0, 21)],
  ['NUL byte at the end', H32.slice(0, 31) + '\0'],
  ['NUL byte in the middle', H32.slice(0, 15) + '\0' + H32.slice(0, 16)],
  ['trailing newline', H32 + '\n'],
  ['leading newline', '\n' + H32],
  ['31 characters', H32.slice(0, 31)],
  ['33 characters', H32 + 'a'],
  ['uppercase hex', H32.toUpperCase()],
  ['uuid with dashes', '123e4567-e89b-12d3-a456-426614174000'],
  ['non-hex letter g', 'g' + H32.slice(1)],
  ['Arabic-Indic digit in place of a digit', H32.slice(0, 10) + '\u0663' + H32.slice(11)],
  ['fullwidth digit in place of a digit', H32.slice(0, 10) + '\uFF11' + H32.slice(11)],
  ['leading space', ' ' + H32.slice(0, 31)],
  ['trailing space', H32.slice(0, 31) + ' '],
  ['percent encoded traversal', '%2e%2e%2f' + H32.slice(0, 23)],
  ['only dots', '.'.repeat(32)],
  ['dot segment hidden inside the length', H32.slice(0, 30) + '..'],
];
const notStrings: Array<[string, unknown]> = [
  ['undefined', undefined],
  ['null', null],
  ['a number', 42],
  ['a plain object', {}],
  ['an array', []],
  ['a buffer holding 32 hex characters', Buffer.from(H32)],
  ['a String object', new String('a'.repeat(32))],
];

describe('a key that is not a generated id cannot be constructed', () => {
  test.each(both([['zeros', '0'.repeat(32)], ['mixed digits and letters', H32], ['all f', 'f'.repeat(32)]]))(
    '%s is accepted and keeps its value',
    (_name: string, kind: string, v: string) => {
      const out = attempt(kind, v);
      expect(out.threw).toBe(false);
      expect(out.result instanceof keys().StorageKey).toBe(true);
      expect(out.result.value).toBe(v);
      expect(String(out.result)).toBe(v);
    },
  );

  test('newStorageKey returns a key that matches the alphabet and two calls differ', () => {
    const m = keys();
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const k = m.newStorageKey();
      expect(k instanceof m.StorageKey).toBe(true);
      expect(/^[0-9a-f]{32}$/.test(k.value)).toBe(true);
      seen.add(k.value);
    }
    expect(seen.size).toBe(50);
  });

  test.each(both(refused))('%s is refused', (_name: string, kind: string, v: string) => {
    expectRefused(kind, v);
  });

  test.each(both(notStrings))('%s is refused', (_name: string, kind: string, v: unknown) => {
    expectRefused(kind, v);
  });

  test('a refused value never produces an instance', () => {
    for (const kind of KINDS) {
      for (const value of ['../x', '', H32 + '\n', undefined]) {
        const out = attempt(kind, value);
        expect(out.threw).toBe(true);
        expect(out.result).toBeUndefined();
      }
    }
  });

  test('the alphabet is the whole check', () => {
    const rand = seeded(17);
    let accepted = 0;
    for (let i = 0; i < 4000; i++) {
      const chars = Array.from({ length: 32 }, () => pick(rand, i % 2 === 0 ? ASCII : HEX));
      if (i % 2 === 1) chars[Math.floor(rand() * 32)] = pick(rand, ASCII);
      const s = chars.join('');
      const expected = s.length === 32 && !s.includes('\n') && /^[0-9a-f]{32}$/.test(s);
      const out = attempt(KINDS[(i >> 1) % 2], s);
      expect(!out.threw).toBe(expected);
      if (expected) {
        accepted++;
        expect(out.result.value).toBe(s);
      }
    }
    expect(accepted).toBeGreaterThan(100);
  });

  test('500 generated hex strings are all accepted', () => {
    const rand = seeded(99);
    for (let i = 0; i < 500; i++) {
      const s = Array.from({ length: 32 }, () => pick(rand, HEX)).join('');
      const out = attempt(KINDS[i % 2], s);
      expect(out.threw).toBe(false);
      expect(out.result.value).toBe(s);
    }
  });

  test('the key value cannot be changed after construction', () => {
    const k = keys().storageKey('a'.repeat(32));
    try {
      (k as any).value = '../x';
    } catch {
      // a throwing implementation is fine, a silently ignoring one too
    }
    expect(k.value).toBe('a'.repeat(32));
    expect(String(k)).toBe('a'.repeat(32));
  });
});
