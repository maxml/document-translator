import { mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function parseArgs(argv) {
  const result = { root: null, check: false, options: {}, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--') || arg.length < 3) {
      result.positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (name === 'check') {
      result.check = true;
      continue;
    }
    const next = argv[i + 1];
    const hasValue = next !== undefined && !next.startsWith('--');
    if (hasValue) i++;
    if (name === 'root') {
      if (hasValue) result.root = next;
    } else {
      result.options[name] = hasValue ? next : true;
    }
  }
  return result;
}

export function readIfExists(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null;
    throw error;
  }
}

export function listFiles(root, subdir = '') {
  const base = join(root, subdir);
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return;
      throw error;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        walk(full);
      } else if (entry.isFile()) {
        out.push(relative(root, full).split(sep).join('/'));
      }
    }
  };
  walk(base);
  return out.sort(byCodeUnit);
}

export function isMain(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  const real = (p) => {
    try {
      return realpathSync(p);
    } catch {
      return resolve(p);
    }
  };
  return real(entry) === real(fileURLToPath(metaUrl));
}

export async function runCli(name, generate, argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const root = args.root ? resolve(args.root) : REPO_ROOT;
  const { files, errors } = await generate(root, args.options);
  if (errors && errors.length > 0) {
    for (const error of errors) process.stderr.write(`${name}: ${error}\n`);
    return 1;
  }
  const paths = Object.keys(files).sort(byCodeUnit);
  const stale = paths.filter((path) => readIfExists(join(root, path)) !== files[path]);
  if (args.check) {
    for (const path of stale)
      process.stderr.write(`${name}: ${path} is out of date; run: node tools/gen/${name}.mjs\n`);
    return stale.length > 0 ? 1 : 0;
  }
  for (const path of stale) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, files[path]);
    process.stdout.write(`${name}: wrote ${path}\n`);
  }
  return 0;
}
