import { afterEach, test, expect } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, goodTree, makeTree, cleanupTrees, run } from './testkit.mjs';

afterEach(cleanupTrees);

function read(dir, rel) {
  return fs.readFileSync(path.join(dir, rel), 'utf8');
}

function write(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const manifestFiles = {
  'package.json': JSON.stringify({
    name: 'root',
    packageManager: 'pnpm@9.0.0',
    dependencies: { beta: '1.0.0', alpha: '^2.0.0' },
    devDependencies: { gamma: '~3.0.0' },
  }),
  '.nvmrc': '24.1.0\n',
  'apps/api/package.json': JSON.stringify({
    name: '@x/api',
    dependencies: { zed: '^1.0.0' },
    devDependencies: { why: '~2.0.0' },
  }),
  'packages/lib/package.json': JSON.stringify({ name: '@x/lib' }),
};

const adrIndex = [
  '# ADR',
  '',
  '| Number | Title | Status | Record |',
  '| --- | --- | --- | --- |',
  '| 0001 | 0001 One | accepted | [0001-one.md](0001-one.md) |',
  '',
].join('\n');

test('tech-stack generates memory/techStack.md from the manifests and --check fails after a hand edit or a changed manifest', () => {
  const dir = makeTree(goodTree(manifestFiles));
  let result = run('tech-stack.mjs', [], dir);
  expect(result.status).toBe(0);
  const text = read(dir, 'memory/techStack.md');
  expect(text).toContain('Runtime: Node.js 24.1.0, pnpm@9.0.0.');
  expect(text).toContain('| alpha | ^2.0.0 |');
  expect(text.indexOf('| alpha | ^2.0.0 |')).toBeLessThan(text.indexOf('| beta | 1.0.0 |'));
  expect(text).toContain('| zed | ^1.0.0 | runtime |');
  expect(text).toContain('| why | ~2.0.0 | development |');
  expect(text).toContain('Package: @x/lib');
  expect(text).toContain('No dependencies.');
  expect(run('tech-stack.mjs', ['--check'], dir).status).toBe(0);
  write(dir, 'memory/techStack.md', text.replace('| alpha | ^2.0.0 |', '| alpha | 9.0.0 |'));
  result = run('tech-stack.mjs', ['--check'], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('memory/techStack.md is out of date or was edited by hand');
  run('tech-stack.mjs', [], dir);
  const pkg = JSON.parse(read(dir, 'package.json'));
  pkg.dependencies.alpha = '^3.0.0';
  write(dir, 'package.json', JSON.stringify(pkg));
  result = run('tech-stack.mjs', ['--check'], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('memory/techStack.md is out of date or was edited by hand');
  const missing = makeTree(goodTree({ 'package.json': null }));
  result = run('tech-stack.mjs', [], missing);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('package.json is missing');
  expect(run('tech-stack.mjs', ['--check'], REPO_ROOT).status).toBe(0);
});

test('overview is derived from the memory files, the contracts file and the ADR index and a hand edit fails the check', () => {
  const dir = makeTree(goodTree({ 'docs/adr/README.md': adrIndex }));
  expect(run('overview.mjs', [], dir).status).toBe(0);
  const text = read(dir, 'OVERVIEW.md');
  const first = text.split('\n')[0];
  expect(first).toContain('derived');
  expect(first).toContain('node tools/docs/overview.mjs');
  expect(text).toContain('## Project brief');
  expect(text).toContain('Why the product exists.');
  expect(text).toContain('No contract has landed yet.');
  expect(text).toContain('](docs/adr/0001-one.md)');
  expect(run('overview.mjs', ['--check'], dir).status).toBe(0);
  write(dir, 'OVERVIEW.md', text.replace('Why the product exists.', 'Why the product changed.'));
  let result = run('overview.mjs', ['--check'], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('OVERVIEW.md is out of date or was edited by hand');
  run('overview.mjs', [], dir);
  write(dir, 'memory/projectBrief.md', read(dir, 'memory/projectBrief.md').replace('Why the product exists.', 'Updated summary.'));
  expect(run('overview.mjs', ['--check'], dir).status).toBe(1);
  const missing = makeTree(goodTree({ 'memory/systemPatterns.md': null }));
  result = run('overview.mjs', [], missing);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('memory/systemPatterns.md is missing');
  const noTable = makeTree(goodTree({ 'docs/adr/README.md': '# ADR\n\nNo records.\n' }));
  result = run('overview.mjs', [], noTable);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('docs/adr/README.md has no table');
  expect(run('overview.mjs', ['--check'], REPO_ROOT).status).toBe(0);
});

test('the product check runs every document check and fails when a generated file was edited', () => {
  const dir = makeTree(goodTree({ ...manifestFiles, 'docs/adr/README.md': adrIndex }));
  for (const script of ['tech-stack.mjs', 'contracts.mjs', 'overview.mjs']) {
    expect(run(script, [], dir).status).toBe(0);
  }
  expect(run('product-check.mjs', [], dir).status).toBe(0);
  write(dir, 'OVERVIEW.md', `${read(dir, 'OVERVIEW.md')}\nHand edit.\n`);
  let result = run('product-check.mjs', [], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('docs: overview.mjs --check exited 1');
  run('overview.mjs', [], dir);
  fs.unlinkSync(path.join(dir, 'memory/projectBrief.md'));
  result = run('product-check.mjs', [], dir);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('docs: check.mjs exited 1');
  expect(run('product-check.mjs', [], REPO_ROOT).status).toBe(0);
});
