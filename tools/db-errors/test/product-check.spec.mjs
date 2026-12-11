import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const made = [];
const BAD = "if (e.code === 'P2002') {}\n";

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt020-pc-'));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

function run(args) {
  return spawnSync(
    process.execPath,
    [path.join(process.cwd(), 'tools/db-errors/product-check.mjs'), ...args],
    { encoding: 'utf8', cwd: process.cwd() },
  );
}

function judged(res) {
  expect(res.error).toBeUndefined();
  expect(res.signal).toBeNull();
  expect(res.stderr).not.toMatch(/Cannot find module/);
  return res;
}

function fails(res) {
  judged(res);
  expect(typeof res.status).toBe('number');
  expect(res.status).not.toBe(0);
  return res;
}

function git(cwd, ...args) {
  const res = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
    { encoding: 'utf8', cwd },
  );
  expect(res.error).toBeUndefined();
  expect(res.status).toBe(0);
  return res;
}

afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

describe('db-errors product-check', () => {
  test('the repository itself passes', () => {
    expect(judged(run([])).status).toBe(0);
  });

  const forms = [
    "if (e.code === 'P2002') {}",
    'if (e.code === "P2010") {}',
    'const c = `P2034`;',
    "if (e.code === 'P2028') {}",
    "if (e.code === 'P2025') {}",
  ];
  const places = ['packages/other/handler.ts', 'apps/api/src/x.ts'];
  const cases = forms.flatMap((src) => places.map((rel) => [rel, src]));

  test.each(cases)(
    'a code written as a literal outside packages/db fails, with the file named (%s)',
    (rel, src) => {
      const res = fails(run([tree({ [rel]: src + '\n' })]));
      expect(res.stderr).toContain(rel);
    },
  );

  test('--root works like the positional path', () => {
    const bad = tree({ 'packages/other/handler.ts': BAD });
    const positional = fails(run([bad]));
    const flagged = fails(run(['--root', bad]));
    expect(flagged.status).toBe(positional.status);
    const clean = tree({ 'apps/api/src/ok.ts': 'export const ok = 1;\n' });
    expect(judged(run([clean])).status).toBe(0);
    expect(judged(run(['--root', clean])).status).toBe(0);
  });

  test('the allowed places are not judged', () => {
    const allowed = tree({
      'packages/db/src/errors.ts': "export const UNIQUE = 'P2002';\n",
      'tools/probe/p.ts': "export const P = 'P2034';\n",
      'docs/x.md': 'Prisma reports P2002 on unique violations.\n',
      'apps/api/src/ok.ts': 'export const ok = 1;\n',
    });
    expect(judged(run([allowed])).status).toBe(0);
    const mixed = tree({
      'packages/db/src/errors.ts': "export const UNIQUE = 'P2002';\n",
      'packages/other/handler.ts': BAD,
    });
    const res = fails(run([mixed]));
    expect(res.stderr).toContain('packages/other/handler.ts');
    expect(res.stderr).not.toContain('packages/db/src');
  });

  test('a tree with no code literal passes', () => {
    const root = tree({
      'apps/api/src/a.ts': "import { uniqueViolation } from '@x/db';\nif (uniqueViolation(e)) {}\n",
      'packages/other/b.ts': "const word = 'P';\nconst n = 2002;\n",
    });
    expect(judged(run([root])).status).toBe(0);
  });

  test('the check reads packages as well as apps', () => {
    const onlyPackages = tree({ 'packages/other/handler.ts': BAD });
    expect(fails(run([onlyPackages])).stderr).toContain('packages/other/handler.ts');
    const onlyApps = tree({ 'apps/web/x.ts': BAD });
    expect(fails(run([onlyApps])).stderr).toContain('apps/web/x.ts');
  });

  test('the fixture of the ticket fails the check', () => {
    const res = fails(run(['tools/db-errors/fixtures/outside-package']));
    expect(res.stderr).toContain('packages/other/');
  });

  test('the repository check discovers it', () => {
    const root = tree({ 'packages/other/handler.ts': BAD });
    const dir = path.join(root, 'tools/db-errors');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(
      path.join(process.cwd(), 'tools/db-errors/product-check.mjs'),
      path.join(dir, 'product-check.mjs'),
    );
    git(root, 'init');
    git(root, 'add', '-A');
    const product = path.join(process.cwd(), 'tools/workspace/product.mjs');
    const go = () =>
      spawnSync(process.execPath, [product, '--root', root], { encoding: 'utf8', cwd: process.cwd() });
    const bad = go();
    expect(bad.error).toBeUndefined();
    expect(bad.signal).toBeNull();
    expect(typeof bad.status).toBe('number');
    expect(bad.status).not.toBe(0);
    expect(bad.stdout + bad.stderr).toContain('tools/db-errors/product-check.mjs');
    git(root, 'rm', '-f', 'packages/other/handler.ts');
    const good = go();
    expect(good.error).toBeUndefined();
    expect(good.status).toBe(0);
  });
});
