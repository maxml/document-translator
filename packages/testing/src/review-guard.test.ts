import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadSourceModule } from './test-support/module-loaders';

// Reviewer red tests (pre-code, risk class guard; spec k-testing.md 4.A layer 3 and 4.B).
// The frozen guard.test.ts loads ONE condition per exports entry, and only the entries in
// "exports". These tests close the two bypasses that leaves open, plus container reuse.
// Written by the reviewer, not the author: do not weaken them.

const packageDir = join(__dirname, '..');
const manifestPath = join(packageDir, 'package.json');

function loadWith(file: string, nodeEnv: string | undefined): Record<string, unknown> {
  const saved = process.env.NODE_ENV;
  try {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
    let mod: Record<string, unknown> = {};
    jest.isolateModules(() => {
      mod = loadSourceModule(packageDir, file);
    });
    return mod;
  } finally {
    if (saved === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved;
  }
}

/** Every file target of every condition of every exports entry ("types" excluded). */
function allExportTargets(): Array<[string, string]> {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { exports?: unknown };
  const out: Array<[string, string]> = [];
  const walk = (label: string, node: unknown): void => {
    if (typeof node === 'string') {
      out.push([label, join(packageDir, node)]);
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        if (k === 'types') continue;
        walk(`${label} [${k}]`, v);
      }
    }
  };
  for (const [sub, target] of Object.entries((manifest.exports ?? {}) as Record<string, unknown>)) {
    walk(sub, target);
  }
  return out;
}

/** Every non-test module under src: reachable by a relative import that skips "exports". */
function internalModules(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) return name === 'test-support' ? [] : walk(abs);
      return /\.ts$/.test(name) && !/\.(test|spec)\.ts$/.test(name) && !/\.d\.ts$/.test(name)
        ? [abs]
        : [];
    });
  return walk(join(packageDir, 'src'));
}

const BAD_ENVS: Array<string | undefined> = ['production', undefined];
// The guard's own module may stay loadable: exporting only guard predicates leaks nothing.
const GUARD_ONLY = { has: (name: string) => /^(assert|is)TestRuntime$/.test(name) };

describe('RV7: every condition of every exports entry is guarded', () => {
  const targets = existsSync(manifestPath) ? allExportTargets() : [];

  it('precondition: the package manifest exists and exports more than one target', () => {
    expect(existsSync(manifestPath)).toBe(true);
    expect(targets.length).toBeGreaterThanOrEqual(3);
  });

  for (const [label, file] of targets) {
    describe(`${label} -> ${relative(packageDir, file)}`, () => {
      it('control: loads under NODE_ENV=test (so a throw below is the guard, not a load error)', () => {
        expect(() => loadWith(file, 'test')).not.toThrow();
      });
      for (const env of BAD_ENVS) {
        it(`throws under NODE_ENV=${String(env)}`, () => {
          expect(() => loadWith(file, env)).toThrow();
        });
      }
    });
  }
});

describe('RV8: an internal module loaded by relative path (skipping "exports") is guarded too', () => {
  const modules = existsSync(join(packageDir, 'src')) ? internalModules() : [];

  it('precondition: the factory and issuer modules exist', () => {
    const names = modules.map((m) => relative(join(packageDir, 'src'), m));
    expect(names).toEqual(
      expect.arrayContaining(['jwks.ts', 'postgres.ts', 'rabbit.ts']),
    );
  });

  for (const file of modules) {
    const rel = relative(packageDir, file);
    describe(rel, () => {
      it('control: loads under NODE_ENV=test', () => {
        expect(() => loadWith(file, 'test')).not.toThrow();
      });
      for (const env of BAD_ENVS) {
        it(`throws under NODE_ENV=${String(env)}, unless it exports nothing but the guard`, () => {
          let exported: string[] | null;
          try {
            exported = Object.keys(loadWith(file, env)).filter((k) => k !== '__esModule');
          } catch {
            exported = null; // threw: guarded
          }
          if (exported !== null) {
            expect([rel, exported.filter((k) => !GUARD_ONLY.has(k))]).toEqual([rel, []]);
          }
        });
      }
    });
  }
});

describe('RV9: no container outlives the run by reuse', () => {
  // `.withReuse()` containers are not reaped by Ryuk and survive every run on a machine with
  // TESTCONTAINERS_REUSE_ENABLE=true (or testcontainers.reuse.enable in
  // ~/.testcontainers.properties): leftovers the frozen cleanup test sees only on such a
  // machine.
  const modules = existsSync(join(packageDir, 'src')) ? internalModules() : [];

  it('precondition: factory sources exist', () => {
    expect(modules.length).toBeGreaterThanOrEqual(4);
  });

  it('no package source calls withReuse', () => {
    const offenders = modules
      .filter((f) => /withReuse\s*\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(packageDir, f));
    expect(offenders).toEqual([]);
  });
});
