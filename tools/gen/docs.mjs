import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { REPO_ROOT, isMain, listFiles, parseArgs, readIfExists, runCli } from './lib.mjs';
import { KINDS, assemble } from './fragments.mjs';
import { validateSamplePaths } from './sample-paths.mjs';

export async function generate(root) {
  const files = {};
  const errors = [];
  for (const kind of KINDS) {
    const initialPath = `${kind.dir}/000-initial.md`;
    let base = await readIfExists(join(root, initialPath));
    if (base === null) {
      base = await readIfExists(join(root, kind.rootFile));
      if (base === null) continue;
      files[initialPath] = base;
    }
    const prefix = `${kind.dir}/`;
    const fragments = [];
    for (const path of await listFiles(root, kind.dir)) {
      const rest = path.slice(prefix.length);
      if (!path.startsWith(prefix) || rest.includes('/')) continue;
      if (!path.endsWith('.md') || path === initialPath) continue;
      const text = (await readIfExists(join(root, path))) ?? '';
      fragments.push({ path, text });
    }
    const result = assemble(kind, base, fragments);
    errors.push(...result.errors);
    files[kind.rootFile] = result.text;
  }
  errors.push(...(await validateSamplePaths(root)));
  return { files, errors };
}

function writeText(dir, name, text) {
  const target = join(dir, name);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
}

export async function baseline(argv) {
  const args = parseArgs(argv);
  const revision = args.options['check-baseline'];
  if (typeof revision !== 'string') {
    process.stderr.write('docs: --check-baseline needs a revision\n');
    return 1;
  }
  const root = args.root ? resolve(args.root) : REPO_ROOT;
  let failed = false;
  for (const kind of KINDS) {
    const initialPath = `${kind.dir}/000-initial.md`;
    const base = await readIfExists(join(root, initialPath));
    if (base === null && (await readIfExists(join(root, kind.rootFile))) === null) continue;
    if (base === null) {
      process.stderr.write(`docs: ${initialPath} does not exist\n`);
      return 1;
    }
    const assembled = assemble(kind, base, []).text;
    const shown = spawnSync('git', ['show', `${revision}:${kind.rootFile}`], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (shown.error || shown.status !== 0) {
      const reason = shown.stderr || (shown.error ? shown.error.message : '');
      process.stderr.write(`docs: git show failed for ${kind.rootFile}: ${reason}\n`);
      return 1;
    }
    const tmp = mkdtempSync(join(tmpdir(), 'docs-baseline-'));
    try {
      writeText(tmp, `assembled/${kind.rootFile}`, assembled);
      writeText(tmp, `revision/${kind.rootFile}`, shown.stdout);
      const diff = spawnSync(
        'git',
        [
          'diff',
          '--no-index',
          '--exit-code',
          '--',
          `revision/${kind.rootFile}`,
          `assembled/${kind.rootFile}`,
        ],
        { cwd: tmp, encoding: 'utf8' },
      );
      if (diff.stdout) process.stdout.write(diff.stdout);
      if (diff.status !== 0) failed = true;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (failed) return 1;
  console.log(`docs: the first fragments equal the root files at ${revision}`);
  return 0;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  process.exitCode = argv.includes('--check-baseline')
    ? await baseline(argv)
    : await runCli('docs', generate, argv);
}
