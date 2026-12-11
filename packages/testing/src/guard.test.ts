import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSourceModule } from './test-support/module-loaders';

// criterion 5 (4.A layer 3): every public entry module throws at load unless
// NODE_ENV is exactly 'test' (allow-list, fail closed); TESTCONTAINERS_RYUK_DISABLED
// makes loading throw. Entries are discovered mechanically from package.json "exports".

const packageDir = join(__dirname, '..');
const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
  exports?: Record<string, string | Record<string, string>>;
};

function entryFile(target: string | Record<string, string>): string {
  const t =
    typeof target === 'string'
      ? target
      : (target.require ?? target.default ?? target.node ?? target.import);
  if (!t) throw new Error(`no loadable condition in ${JSON.stringify(target)}`);
  return join(packageDir, t);
}

const entries = Object.entries(manifest.exports ?? {}).map(([sub, target]) => [
  sub,
  entryFile(target),
]) as Array<[string, string]>;

function loadWith(file: string, env: { NODE_ENV: string | undefined; ryuk?: string }): void {
  const savedNodeEnv = process.env.NODE_ENV;
  const savedRyuk = process.env.TESTCONTAINERS_RYUK_DISABLED;
  try {
    if (env.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env.NODE_ENV;
    if (env.ryuk === undefined) delete process.env.TESTCONTAINERS_RYUK_DISABLED;
    else process.env.TESTCONTAINERS_RYUK_DISABLED = env.ryuk;
    jest.isolateModules(() => {
      loadSourceModule(packageDir, file);
    });
  } finally {
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedNodeEnv;
    if (savedRyuk === undefined) delete process.env.TESTCONTAINERS_RYUK_DISABLED;
    else process.env.TESTCONTAINERS_RYUK_DISABLED = savedRyuk;
  }
}

describe('criterion 5: runtime guard on every public entry', () => {
  it('exposes the root entry and the jwks and postgres subpaths (so the matrix is not empty)', () => {
    const subs = entries.map(([s]) => s);
    expect(subs).toEqual(expect.arrayContaining(['.', './jwks', './postgres']));
  });

  for (const [sub, file] of entries) {
    describe(`entry ${sub}`, () => {
      it('loads when NODE_ENV is exactly "test"', () => {
        expect(() => loadWith(file, { NODE_ENV: 'test' })).not.toThrow();
      });

      for (const bad of [
        'production',
        'prod',
        'staging',
        'development',
        '',
        'Test',
        'TEST',
        ' test',
        'test ',
        'testing',
      ]) {
        it(`throws before exporting anything when NODE_ENV=${JSON.stringify(bad)}`, () => {
          expect(() => loadWith(file, { NODE_ENV: bad })).toThrow();
        });
      }

      it('throws when NODE_ENV is unset', () => {
        expect(() => loadWith(file, { NODE_ENV: undefined })).toThrow();
      });

      for (const ryuk of ['true', '1', 'false', '0', '']) {
        it(`throws when TESTCONTAINERS_RYUK_DISABLED=${JSON.stringify(ryuk)} (Ryuk must stay on)`, () => {
          expect(() => loadWith(file, { NODE_ENV: 'test', ryuk })).toThrow();
        });
      }
    });
  }
});
