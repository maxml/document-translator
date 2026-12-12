import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '../../../..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', 'test', 'tests', '__tests__']);
// Matches from '<spec>', require('<spec>'), import('<spec>'); group 2 is the package name.
const SPECIFIER = /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)(['"])(@document-translator\/[^'"/]+)(?:\/[^'"]*)?\1/g;

// Recursively list non-test TypeScript sources.
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...sources(full));
    } else if (/\.tsx?$/.test(entry.name) && !/\.(spec|test)\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// Workspace packages imported by one file.
function imported(file: string): Set<string> {
  const text = fs.readFileSync(file, 'utf8');
  const names = new Set<string>();
  for (const match of text.matchAll(SPECIFIER)) names.add(match[2]);
  return names;
}

// Keys of dependencies and devDependencies of an app manifest.
function declared(appDir: string): string[] {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, appDir, 'package.json'), 'utf8'),
  ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
}

// Union of imported workspace packages over all sources of an app.
function importedByApp(appDir: string): Set<string> {
  const all = new Set<string>();
  for (const file of sources(path.join(root, appDir, 'src'))) {
    for (const name of imported(file)) all.add(name);
  }
  return all;
}

describe('the manifests list every workspace package the sources import', () => {
  test.each(['apps/worker', 'apps/api'])('%s', (app) => {
    const have = new Set(declared(app));
    const missing = [...importedByApp(app)].filter((name) => !have.has(name)).sort();
    expect(missing).toEqual([]);
  });
});

test('the worker manifest declares the packages the runtime needs', () => {
  expect(declared('apps/worker')).toEqual(
    expect.arrayContaining([
      '@document-translator/config',
      '@document-translator/db',
      '@document-translator/queue',
    ]),
  );
});

test('the api manifest declares the configuration package', () => {
  expect(declared('apps/api')).toContain('@document-translator/config');
});

test('the worker sources import the configuration package for the deadline check', () => {
  expect(importedByApp('apps/worker').has('@document-translator/config')).toBe(true);
});

test('the api sources import the configuration package for the deadline check', () => {
  expect(importedByApp('apps/api').has('@document-translator/config')).toBe(true);
});
