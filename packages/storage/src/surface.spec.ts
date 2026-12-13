import { makeRoot, removeRoots } from '../testing';

const fs = require('node:fs');
const path = require('node:path');

type Tree = Record<string, string>;
type Report = { failures: Array<{ code: string; file?: string }> };

const surface = () => require('./surface');
const check = (root: string): Promise<Report> => surface().checkStorageSurface({ root });
const repoRoot: string = path.resolve(__dirname, '../../..');
const DRIVER = 'packages/storage/src/volume-driver.ts';
const STORAGE_MANIFEST = 'packages/storage/package.json';
const FS_IMPORT = "import fs from 'node:fs';\n";
const SAVE = 'apps/api/src/uploads/save.ts';

const GOOD: Tree = {
  [STORAGE_MANIFEST]: '{"name":"@document-translator/storage","dependencies":{"@nestjs/storage":"1.0.0"}}',
  [DRIVER]: [
    "import { LocalDisk } from '@nestjs/storage';",
    "import * as fs from 'node:fs/promises';",
    "export const driver = () => new LocalDisk({ root: '/x' });",
    'export const sweep = (d: string) => fs.readdir(d);',
    '',
  ].join('\n'),
  'packages/storage/src/index.ts': "export * from './volume-driver';\n",
  'apps/api/src/main.ts': 'export const main = () => 1;\n',
  'apps/api/package.json': '{"name":"api","dependencies":{}}',
};

const makeTree = async (files: Tree): Promise<string> => {
  const root: string = await makeRoot();
  for (const [rel, text] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return root;
};
const without = (tree: Tree, key: string): Tree => {
  const copy = { ...tree };
  delete copy[key];
  return copy;
};
const codes = (r: Report): string[] => r.failures.map((f) => f.code).sort();
const failedFiles = (r: Report): Array<string | undefined> => r.failures.map((f) => f.file);
const readJson = (file: string): any => JSON.parse(fs.readFileSync(file, 'utf8'));
const checkTree = async (files: Tree): Promise<Report> => check(await makeTree(files));

const workspaceDirs = (group: string): string[] => {
  const dir = path.join(repoRoot, group);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e: any) => e.isDirectory())
    .map((e: any) => `${group}/${e.name}`)
    .sort();
};
const SKIP_DIRS = new Set(['node_modules', 'dist', 'testing', 'e2e', '__tests__', 'test', 'fixtures']);
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const SKIP_FILE = /(\.spec\.ts|\.test\.ts)$|^test-helpers\.ts$|^test-support\.ts$/;
const SOURCE_TREE_CHECKS = ['packages/plans/src/surface.ts'];
const walkSources = (dir: string, rel: string): string[] => {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...walkSources(path.join(dir, e.name), `${rel}/${e.name}`));
    } else if (SOURCE.test(e.name) && !SKIP_FILE.test(e.name)) {
      out.push(`${rel}/${e.name}`);
    }
  }
  return out;
};
const realSources = (): string[] => {
  const out: string[] = [];
  for (const d of [...workspaceDirs('apps'), ...workspaceDirs('packages')]) {
    if (d === 'packages/testing' || d === 'packages/ui') continue;
    const src = path.join(repoRoot, d, 'src');
    if (fs.existsSync(src)) out.push(...walkSources(src, `${d}/src`));
  }
  return out.sort();
};

afterAll(async () => {
  await removeRoots();
});

describe('file system calls for stored files exist in the driver module only and the module is built on the storage package', () => {
  describe('real tree', () => {
    test('the real tree passes', async () => {
      expect((await check(repoRoot)).failures).toEqual([]);
    });
    test('the real driver module exists, imports the storage package and the package declares it', () => {
      const driver = path.join(repoRoot, DRIVER);
      expect(fs.existsSync(driver)).toBe(true);
      expect(fs.readFileSync(driver, 'utf8')).toMatch(/from\s+'@nestjs\/storage'/);
      const manifest = readJson(path.join(repoRoot, STORAGE_MANIFEST));
      const version = manifest.dependencies['@nestjs/storage'];
      expect(typeof version).toBe('string');
      expect(version.length).toBeGreaterThan(0);
    });
    test('only the storage package lists @nestjs/storage in a manifest', () => {
      const listed = [...workspaceDirs('apps'), ...workspaceDirs('packages')]
        .map((d) => `${d}/package.json`)
        .filter((p) => fs.existsSync(path.join(repoRoot, p)))
        .filter((p) => {
          const m = readJson(path.join(repoRoot, p));
          return '@nestjs/storage' in (m.dependencies ?? {}) || '@nestjs/storage' in (m.devDependencies ?? {});
        });
      expect(listed).toEqual(['packages/storage/package.json']);
    });
    test('no source file outside the driver module of the real tree imports the file system or the storage package', () => {
      const read = (rel: string): string => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
      const scanned = realSources();
      expect(scanned).toContain(DRIVER);
      const fsUsers = scanned.filter(
        (rel) => rel !== DRIVER && !SOURCE_TREE_CHECKS.includes(rel) && /(from|require\()\s*['"](node:)?fs(\/promises)?['"]/.test(read(rel)),
      );
      const storageUsers = scanned.filter((rel) => !rel.startsWith('packages/storage/src/') && /['"]@nestjs\/storage/.test(read(rel)));
      expect(fsUsers).toEqual([]);
      expect(storageUsers).toEqual([]);
    });
  });

  describe('fixture trees', () => {
    test('the base tree passes', async () => {
      expect((await checkTree(GOOD)).failures).toEqual([]);
    });

    test.each([
      "import fs from 'node:fs';",
      "import { writeFile } from 'fs/promises';",
      "import * as f from 'node:fs/promises';",
      "const fs = require('fs');",
      "export * from 'node:fs';",
      "import 'node:fs';",
      "const m = await import('node:fs/promises');",
      "import fse from 'fs-extra';",
      "import gfs from 'graceful-fs';",
      "const fs = process.getBuiltinModule('node:fs');",
    ])('a consumer that uses the file system fails: %s', async (text) => {
      const r = await checkTree({ ...GOOD, [SAVE]: `${text}\n` });
      expect(codes(r)).toEqual(['fs_outside_driver']);
      expect(failedFiles(r)).toEqual([SAVE]);
    });

    test.each([
      ['js', "const fs = require('node:fs');"],
      ['mjs', "import fs from 'node:fs';"],
      ['cjs', "const { readFile } = require('fs/promises');"],
    ])('a .%s consumer that uses the file system fails', async (ext, text) => {
      const file = `apps/api/src/uploads/save.${ext}`;
      const r = await checkTree({ ...GOOD, [file]: `${text}\n` });
      expect(codes(r)).toEqual(['fs_outside_driver']);
      expect(failedFiles(r)).toEqual([file]);
    });

    test.each([
      ['a line comment', "// import fs from 'node:fs'\nexport const a = 1;\n"],
      ['a block comment', "/* import fs from 'node:fs'; */\nexport const a = 1;\n"],
      ['a template string', "const t = `import fs from 'node:fs'`;\n"],
      ['a string that is not an import', "const name = 'node:fs';\n"],
      ['a type only import', "import type { Stats } from 'node:fs';\n"],
      ['node:path', "import * as p from 'node:path';\n"],
      ['node:stream', "import { Readable } from 'node:stream';\n"],
      ['node:crypto', "import { randomBytes } from 'node:crypto';\n"],
    ])('does not count: %s', async (_label, text) => {
      expect(codes(await checkTree({ ...GOOD, [SAVE]: text }))).toEqual([]);
    });

    test('the driver module may use the file system and no other file of the package may', async () => {
      expect((await checkTree(GOOD)).failures).toEqual([]);
      const key = 'packages/storage/src/key.ts';
      const r = await checkTree({ ...GOOD, [key]: FS_IMPORT });
      expect(codes(r)).toEqual(['fs_outside_driver']);
      expect(failedFiles(r)).toEqual([key]);
    });

    test.each([
      'apps/api/src/x.spec.ts',
      'apps/api/src/x.test.ts',
      'apps/api/src/test-helpers.ts',
      'packages/storage/testing/index.ts',
      'packages/storage/e2e/harness.cjs',
      'apps/api/src/__tests__/a.ts',
      'node_modules/x/index.ts',
      'apps/api/node_modules/x/index.ts',
      'packages/x/dist/index.ts',
      'packages/testing/src/state.ts',
      'packages/ui/src/raw-colors.ts',
      'packages/db/bin/migrate.mjs',
      'apps/api/prisma/migrate-deploy.cjs',
      'apps/api/src/jobs/test/real-fixture.ts',
      'apps/worker/src/runtime/test/src-resolve.cjs',
      'packages/engine/src/fixtures/record.mjs',
      'packages/formats/src/adapters/markdown/test-support.ts',
      'packages/plans/src/surface.ts',
    ])('a file that is not scanned may use the file system: %s', async (rel) => {
      expect((await checkTree({ ...GOOD, [rel]: FS_IMPORT })).failures).toEqual([]);
    });

    test.each([
      'apps/api/src/jobs/testing-mode.ts',
      'apps/api/src/contest/x.ts',
      'apps/api/src/jobs/test-run.ts',
      'apps/worker/src/runtime/tests/x.ts',
      'packages/engine/src/fixture.ts',
      'packages/plans/src/limits.ts',
      'packages/plans/src/checks/surface.ts',
      'packages/formats/src/adapters/markdown/test-support.mts',
    ])('a product file beside the skipped ones is scanned and fails: %s', async (rel) => {
      const r = await checkTree({ ...GOOD, [rel]: FS_IMPORT });
      expect(codes(r)).toEqual(['fs_outside_driver']);
      expect(failedFiles(r)).toEqual([rel]);
    });

    test('tooling packages other than testing and ui are scanned', async () => {
      const rel = 'packages/db/src/x.ts';
      const r = await checkTree({ ...GOOD, [rel]: FS_IMPORT });
      expect(codes(r)).toEqual(['fs_outside_driver']);
      expect(failedFiles(r)).toEqual([rel]);
    });

    const STORAGE_IMPORTS = [
      "import { LocalDisk } from '@nestjs/storage';",
      "import { S3Disk } from '@nestjs/storage/something';",
    ];
    test.each(STORAGE_IMPORTS)('the storage package imported outside its package fails: %s', async (text) => {
      const rel = 'apps/api/src/files.ts';
      const r = await checkTree({ ...GOOD, [rel]: `${text}\n` });
      expect(codes(r)).toEqual(['storage_package_outside']);
      expect(failedFiles(r)).toEqual([rel]);
    });
    test.each(STORAGE_IMPORTS)('the storage package imported inside its package passes: %s', async (text) => {
      const r = await checkTree({ ...GOOD, 'packages/storage/src/other.ts': `${text}\n` });
      expect(r.failures).toEqual([]);
    });

    test('a missing driver module fails', async () => {
      expect(codes(await checkTree(without(GOOD, DRIVER)))).toContain('driver_missing');
    });

    test('a driver that does not import the storage package fails', async () => {
      const driver = "import * as fs from 'node:fs/promises';\n// @nestjs/storage\nexport const x = 1;\n";
      const r = await checkTree({ ...GOOD, [DRIVER]: driver });
      expect(codes(r)).toEqual(['driver_not_on_storage_package']);
    });

    test.each([
      ['no dependencies', '{"name":"@document-translator/storage","dependencies":{}}'],
      ['only a dev dependency', '{"name":"@document-translator/storage","dependencies":{},"devDependencies":{"@nestjs/storage":"1.0.0"}}'],
    ])('a package.json without the dependency fails: %s', async (_label, manifest) => {
      const r = await checkTree({ ...GOOD, [STORAGE_MANIFEST]: manifest });
      expect(codes(r)).toEqual(['storage_package_not_declared']);
    });
    test('a missing package.json fails', async () => {
      const r = await checkTree(without(GOOD, STORAGE_MANIFEST));
      expect(codes(r)).toEqual(['storage_package_not_declared']);
    });

    test.each([
      ['dependencies', '{"name":"api","dependencies":{"@nestjs/storage":"1.0.0"}}'],
      ['devDependencies', '{"name":"api","dependencies":{},"devDependencies":{"@nestjs/storage":"1.0.0"}}'],
    ])('another manifest that lists the storage package fails: %s', async (_label, manifest) => {
      const r = await checkTree({ ...GOOD, 'apps/api/package.json': manifest });
      expect(codes(r)).toEqual(['storage_package_declared_elsewhere']);
    });

    test('an import hidden in a string with the same text is not an import but a real one after a comment is', async () => {
      const r = await checkTree({ ...GOOD, [SAVE]: "// import fs from 'node:fs'\nimport fs from 'node:fs';\n" });
      expect(codes(r)).toEqual(['fs_outside_driver']);
      expect(failedFiles(r)).toEqual([SAVE]);
    });
  });
});
