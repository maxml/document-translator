import { test, expect } from '@jest/globals';
import { CONVENTIONS } from './conventions.mjs';
import { cleanup, gen, read, tmpRepo } from './testkit.mjs';

const ordered = CONVENTIONS.filter((c) => c.ordered);
const fixturePath = (pattern, name) => pattern.replace(/\{[^}]+\}/g, name);

test('the ordered conventions are the start-up hooks and the post-engine steps', () => {
  expect(ordered.map((c) => c.id).sort()).toEqual(['post-engine-steps', 'worker-startup']);
});

test.each(ordered.map((c) => [c.id, c]))(
  '%s: hooks and steps are ordered by declaration and a tie fails',
  (_id, convention) => {
    // The paths sort the other way round than the declared order.
    const late = fixturePath(convention.pattern, 'aaa');
    const early = fixturePath(convention.pattern, 'zzz');
    const dir = tmpRepo({
      [late]: 'export const order = 20;\n',
      [early]: 'export const order = 10;\n',
    });
    try {
      expect(gen('barrels.mjs', dir).status).toBe(0);
      const text = read(dir, convention.output);
      expect(text.indexOf('order: 10,')).toBeGreaterThan(-1);
      expect(text.indexOf('order: 10,')).toBeLessThan(text.indexOf('order: 20,'));
      expect(text.indexOf(`path: '${early}'`)).toBeLessThan(text.indexOf(`path: '${late}'`));

      // The same order twice fails and names both paths; nothing is written.
      const tied = tmpRepo({
        [late]: 'export const order = 5;\n',
        [early]: 'export const order = 5;\n',
      });
      try {
        const res = gen('barrels.mjs', tied);
        expect(res.status).not.toBe(0);
        expect(res.err).toContain(late);
        expect(res.err).toContain(early);
        expect(() => read(tied, convention.output)).toThrow();
      } finally {
        cleanup(tied);
      }

      // An entry that declares no order fails and names its path, also when only a comment mentions one.
      for (const source of [
        'export const other = 1;\n',
        '// export const order = 3;\nexport const other = 1;\n',
      ]) {
        const none = tmpRepo({ [late]: 'export const order = 1;\n', [early]: source });
        try {
          const res = gen('barrels.mjs', none);
          expect(res.status).not.toBe(0);
          expect(res.err).toContain(early);
          expect(res.err).not.toContain(late);
        } finally {
          cleanup(none);
        }
      }
    } finally {
      cleanup(dir);
    }
  },
);

test('an unordered convention does not need a declared order', () => {
  const dir = tmpRepo({
    'apps/worker/src/one/handler.ts': 'export {};\n',
    'apps/worker/src/two/handler.ts': 'export {};\n',
  });
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
  } finally {
    cleanup(dir);
  }
});
