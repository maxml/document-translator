#!/usr/bin/env node
// Project graph check: the nx project graph of our own projects has no cycle.
//
// `nx run-many` refuses to start when the projects it runs depend on each other in a loop, so a cycle makes
// `pnpm build` and `pnpm test` fail for everyone who follows the README. `nx graph --file=<file>` writes the
// graph and exits 0 even when it has a cycle, so the check reads the written graph and looks for the cycle
// itself. Projects under a git submodule are not ours (the archify submodule has a cycle of its own) and are
// left out together with every edge that touches them.
//
// usage: node tools/workspace/cycles.mjs [--root <dir>] [--graph <nx graph json>]
// Without --graph the script asks nx for the graph of the workspace at --root. Exit 1: a cycle. Exit 2: the
// graph could not be read; a graph that cannot be read is never reported as "no cycle".
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Paths of the submodules named in .gitmodules, relative to the root.
export function submodulePaths(root) {
  const file = join(root, '.gitmodules');
  if (!existsSync(file)) return [];
  const paths = [];
  for (const m of readFileSync(file, 'utf8').matchAll(/^\s*path\s*=\s*(\S+)\s*$/gm)) paths.push(m[1].replace(/\/+$/, ''));
  return paths;
}

function isUnder(root, dir) {
  return root === dir || root.startsWith(`${dir}/`);
}

// The graph as { name: [target, ...] } restricted to our projects. `graph` is the parsed nx graph file.
export function ownEdges(graph, excludedDirs = []) {
  const nodes = graph?.graph?.nodes;
  const dependencies = graph?.graph?.dependencies;
  if (typeof nodes !== 'object' || nodes === null || typeof dependencies !== 'object' || dependencies === null) {
    throw new Error('not an nx graph file: expected graph.nodes and graph.dependencies');
  }
  const ours = new Set(
    Object.keys(nodes).filter((name) => {
      const dir = String(nodes[name]?.data?.root ?? '').replace(/^\.\//, '');
      return !excludedDirs.some((ex) => isUnder(dir, ex));
    }),
  );
  const edges = new Map([...ours].map((name) => [name, []]));
  for (const [source, list] of Object.entries(dependencies)) {
    if (!ours.has(source)) continue;
    for (const dep of list ?? []) if (ours.has(dep.target)) edges.get(source).push(dep.target);
  }
  return edges;
}

// Every strongly connected component of more than one project, or of one project that depends on itself
// (Tarjan, iterative so that a long chain cannot overflow the stack). Each is returned as one concrete
// cycle path `a -> b -> c -> a`.
export function findCycles(edges) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  let counter = 0;
  for (const start of [...edges.keys()].sort()) {
    if (index.has(start)) continue;
    const work = [[start, 0]];
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const [node, i] = frame;
      if (i === 0) {
        index.set(node, counter);
        low.set(node, counter);
        counter += 1;
        stack.push(node);
        onStack.add(node);
      }
      const next = edges.get(node) ?? [];
      if (i < next.length) {
        frame[1] += 1;
        const target = next[i];
        if (!index.has(target)) {
          work.push([target, 0]);
        } else if (onStack.has(target)) {
          low.set(node, Math.min(low.get(node), index.get(target)));
        }
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }
      if (low.get(node) === index.get(node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        if (component.length > 1 || (edges.get(node) ?? []).includes(node)) components.push(component.sort());
      }
    }
  }
  return components.sort((a, b) => a[0].localeCompare(b[0])).map((component) => cyclePath(edges, component));
}

// One cycle inside a component, found by a walk that stays in the component.
function cyclePath(edges, component) {
  const inside = new Set(component);
  const start = component[0];
  const seen = new Map([[start, 0]]);
  const path = [start];
  let node = start;
  for (;;) {
    const target = (edges.get(node) ?? []).find((t) => inside.has(t));
    if (target === undefined) return [...component, component[0]];
    if (seen.has(target)) return [...path.slice(seen.get(target)), target];
    seen.set(target, path.length);
    path.push(target);
    node = target;
  }
}

// The entry file of the installed nx, run with the node that runs this script. The shell shim in
// node_modules/.bin is not used: a sandboxed run executes it with node, which cannot read a shell script.
function nxBinary(root) {
  const bin = join(root, 'node_modules', 'nx', 'dist', 'bin', 'nx.js');
  return existsSync(bin) ? bin : null;
}

// Ask nx for the graph of the workspace at `root` and return the parsed file.
export function readNxGraph(root) {
  const bin = nxBinary(root);
  if (bin === null) throw new Error(`nx is not installed in ${root} (run pnpm install first)`);
  const dir = mkdtempSync(join(tmpdir(), 'nx-graph-'));
  try {
    const file = join(dir, 'graph.json');
    const run = spawnSync(process.execPath, [bin, 'graph', `--file=${file}`], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_WORKSPACE_DATA_DIRECTORY: join(dir, 'data') },
    });
    if (run.status !== 0 || !existsSync(file)) {
      // The first lines carry the reason; the last lines of a stack trace only say where it was thrown.
      const lines = (run.stderr || run.stdout || '').trim().split('\n').filter((l) => l.trim() !== '');
      throw new Error(`nx graph failed (exit ${run.status}${run.error ? `, ${run.error.message}` : ''}): ${lines.slice(0, 12).join(' | ')}`);
    }
    return JSON.parse(readFileSync(file, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(argv) {
  let root = process.cwd();
  let graphFile = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && i + 1 < argv.length) root = argv[++i];
    else if (argv[i] === '--graph' && i + 1 < argv.length) graphFile = argv[++i];
    else {
      process.stderr.write('usage: node tools/workspace/cycles.mjs [--root <dir>] [--graph <nx graph json>]\n');
      return 2;
    }
  }
  root = resolve(root);
  let edges;
  try {
    const graph = graphFile === null ? readNxGraph(root) : JSON.parse(readFileSync(graphFile, 'utf8'));
    edges = ownEdges(graph, submodulePaths(root));
  } catch (err) {
    process.stderr.write(`cycles: cannot read the project graph: ${err.message}\n`);
    return 2;
  }
  if (edges.size === 0) {
    process.stderr.write('cycles: the project graph has no projects of ours\n');
    return 2;
  }
  const cycles = findCycles(edges);
  for (const cycle of cycles) process.stderr.write(`cycles: project cycle: ${cycle.join(' -> ')}\n`);
  const count = [...edges.values()].reduce((n, list) => n + list.length, 0);
  process.stdout.write(`cycles: ${edges.size} projects, ${count} dependencies, ${cycles.length} cycles\n`);
  return cycles.length > 0 ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
