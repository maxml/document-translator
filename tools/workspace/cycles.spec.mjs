import { test, expect, describe } from '@jest/globals';
import { cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { findCycles, ownEdges, submodulePaths } from './cycles.mjs';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/cycles.mjs');

// An nx graph file as `nx graph --file` writes it: nodes with their root and a dependency list per source.
function graphOf(roots, links) {
  const nodes = {};
  for (const [name, root] of Object.entries(roots)) nodes[name] = { name, type: 'lib', data: { root } };
  const dependencies = Object.fromEntries(Object.keys(roots).map((name) => [name, []]));
  for (const [source, target] of links) dependencies[source].push({ source, target, type: 'static' });
  return { graph: { nodes, dependencies } };
}

const cyclesOf = (graph, excluded = []) => findCycles(ownEdges(graph, excluded));

describe('findCycles', () => {
  test('a graph without a loop has no cycle, also when two paths meet', () => {
    const graph = graphOf({ a: 'packages/a', b: 'packages/b', c: 'packages/c', d: 'packages/d' }, [
      ['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd'],
    ]);
    expect(cyclesOf(graph)).toEqual([]);
  });

  test('the loop that broke the build is reported as a path', () => {
    const graph = graphOf({ queue: 'packages/queue', worker: 'apps/worker', llm: 'packages/llm' }, [
      ['queue', 'worker'], ['worker', 'llm'], ['llm', 'queue'],
    ]);
    expect(cyclesOf(graph)).toEqual([['llm', 'queue', 'worker', 'llm']]);
  });

  test('a project that depends on itself is a cycle', () => {
    expect(cyclesOf(graphOf({ a: 'packages/a' }, [['a', 'a']]))).toEqual([['a', 'a']]);
  });

  test('two separate loops are both reported, and a long chain does not overflow the stack', () => {
    const roots = { a: 'p/a', b: 'p/b', c: 'p/c', d: 'p/d' };
    const links = [['a', 'b'], ['b', 'a'], ['c', 'd'], ['d', 'c']];
    expect(cyclesOf(graphOf(roots, links))).toEqual([['a', 'b', 'a'], ['c', 'd', 'c']]);

    const chain = {};
    const chainLinks = [];
    for (let i = 0; i < 20000; i++) {
      chain[`n${i}`] = `p/n${i}`;
      if (i > 0) chainLinks.push([`n${i - 1}`, `n${i}`]);
    }
    expect(cyclesOf(graphOf(chain, chainLinks))).toEqual([]);
    chainLinks.push(['n19999', 'n0']);
    expect(cyclesOf(graphOf(chain, chainLinks))).toHaveLength(1);
  });

  test('a cycle inside a submodule is not ours, and an edge into it is dropped', () => {
    const graph = graphOf({ ours: 'packages/ours', x: 'tools/archify/x', y: 'tools/archify/y' }, [
      ['x', 'y'], ['y', 'x'], ['ours', 'x'],
    ]);
    expect(cyclesOf(graph)).toHaveLength(1);
    expect(cyclesOf(graph, ['tools/archify'])).toEqual([]);
    expect([...ownEdges(graph, ['tools/archify']).entries()]).toEqual([['ours', []]]);
  });

  test('a directory that only shares a name prefix with a submodule is still ours', () => {
    const graph = graphOf({ a: 'tools/archify-extras/a', b: 'tools/archify-extras/b' }, [['a', 'b'], ['b', 'a']]);
    expect(cyclesOf(graph, ['tools/archify'])).toHaveLength(1);
  });

  test('a file that is not an nx graph is refused, not read as an empty graph', () => {
    expect(() => ownEdges({}, [])).toThrow(/not an nx graph file/);
  });
});

describe('the script', () => {
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', cwd: repoRoot });

  test('exit 1 and the path on a cycle, exit 0 without one, exit 2 on a file it cannot read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cycles-'));
    try {
      const bad = join(dir, 'bad.json');
      const good = join(dir, 'good.json');
      writeFileSync(bad, JSON.stringify(graphOf({ a: 'p/a', b: 'p/b' }, [['a', 'b'], ['b', 'a']])));
      writeFileSync(good, JSON.stringify(graphOf({ a: 'p/a', b: 'p/b' }, [['a', 'b']])));
      writeFileSync(join(dir, 'junk.json'), '{}');

      const cyclic = run('--root', dir, '--graph', bad);
      expect(cyclic.status).toBe(1);
      expect(cyclic.stderr).toContain('project cycle: a -> b -> a');
      expect(run('--root', dir, '--graph', good).status).toBe(0);
      expect(run('--root', dir, '--graph', join(dir, 'junk.json')).status).toBe(2);
      expect(run('--root', dir, '--graph', join(dir, 'missing.json')).status).toBe(2);
      expect(run('--bogus').status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the submodules of this repository are read from .gitmodules', () => {
    expect(submodulePaths(repoRoot)).toEqual(expect.arrayContaining(['tools/archify', 'vendor/pdf-engine']));
  });
});

// The real thing: nx reads our own workspace, in a scratch copy of the tracked files (the manifests alone are
// not enough: some of the dependencies nx finds are imports in source files, tests that load another project
// by path), so the working tree is never edited. node_modules is linked, not copied.
describe('the nx project graph of this repository', () => {
  const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1 << 26 })
    .stdout.split('\0')
    .filter((f) => f !== '');

  function withScratch(mutate, fn) {
    const dir = mkdtempSync(join(tmpdir(), 'cycles-ws-'));
    try {
      for (const rel of tracked) {
        // A submodule is listed as one entry and is a directory: not ours, not copied.
        if (!existsSync(join(repoRoot, rel)) || !lstatSync(join(repoRoot, rel)).isFile()) continue;
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        cpSync(join(repoRoot, rel), join(dir, rel));
      }
      symlinkSync(join(repoRoot, 'node_modules'), join(dir, 'node_modules'));
      mutate(dir);
      return fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  // nx copies its native binary into a cache under the temporary directory and loads it from there. A
  // directory that cannot be created makes nx load the binary in place, from node_modules, which is the
  // only place a sandboxed test run may load it from.
  const env = { ...process.env, NX_NATIVE_FILE_CACHE_DIRECTORY: '/proc/nx-native-cache-unavailable' };
  const check = (dir) => spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8', env });

  test('has no cycle', () => {
    withScratch(() => {}, (dir) => {
      const result = check(dir);
      expect(result.stderr).toBe('');
      expect(result.stdout).toMatch(/^cycles: \d+ projects, \d+ dependencies, 0 cycles$/m);
      expect(result.status).toBe(0);
    });
  }, 120000);

  test('has a cycle once packages/llm stops excluding the worker', () => {
    withScratch((dir) => {
      const file = join(dir, 'packages/llm/package.json');
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      expect(manifest.nx.implicitDependencies).toEqual(['!worker']);
      delete manifest.nx;
      writeFileSync(file, JSON.stringify(manifest, null, 2));
    }, (dir) => {
      const result = check(dir);
      expect(result.stderr).toMatch(/project cycle: .*@document-translator\/llm.* worker /);
      expect(result.status).toBe(1);
    });
  }, 120000);
});
