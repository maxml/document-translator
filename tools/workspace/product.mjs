import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
let root = process.cwd();
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--root' && args[i + 1]) {
    root = resolve(args[i + 1]);
    i += 1;
  }
}

const git = (args) => spawnSync('git', args, {
  cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
});
const violations = [];
const report = (message) => {
  violations.push(message);
  console.error(message);
};

const lsResult = git(['ls-files', '-z']);
const tracked = (lsResult.stdout || '').split('\0').filter(Boolean);
const files = [];
for (const path of tracked) {
  try {
    if (statSync(resolve(root, path)).isFile()) files.push(path);
  } catch {
    // Missing tracked files are ignored.
  }
}

const registered = [];
for (const path of files) {
  if (!/^docs\/sample-paths\/[^/]+\.json$/.test(path)) continue;
  try {
    const parsed = JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    if (Array.isArray(parsed.paths)) {
      for (const entry of parsed.paths) {
        if (typeof entry === 'string') registered.push(entry);
      }
    }
  } catch {
    // Invalid registration files cannot register paths.
  }
}
const isRegistered = (path) => registered.some((entry) =>
  entry.endsWith('/') ? path.startsWith(entry) : path === entry);

for (const path of files) {
  const buffer = readFileSync(resolve(root, path));
  if (buffer.subarray(0, 8000).includes(0) || isRegistered(path)) continue;
  const text = buffer.toString('utf8');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    let outsideLatin = false;
    for (const character of lines[i]) {
      if (/\p{L}/u.test(character) && !/\p{Script=Latin}/u.test(character)) {
        outsideLatin = true;
        break;
      }
    }
    if (outsideLatin) report(`product: ${path}:${i + 1}: text outside the Latin script`);
  }
}

const repoScopes = new Set();
for (const path of files) {
  if (!/^(?:package\.json|(?:apps|packages)\/(?:.+\/)?package\.json)$/.test(path)) continue;
  try {
    const pkg = JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    const match = typeof pkg.name === 'string' && pkg.name.match(/^(@[^/]+)\//);
    if (match) repoScopes.add(match[1]);
  } catch {
    // Invalid package manifests are handled by the checks that can parse them.
  }
}

const lockNames = new Set();
let lockAvailable = false;
const lockPath = resolve(root, 'pnpm-lock.yaml');
try {
  const lock = readFileSync(lockPath, 'utf8');
  lockAvailable = true;
  let inPackages = false;
  for (const line of lock.split(/\r?\n/)) {
    if (line === '---') {
      inPackages = false;
      continue;
    }
    if (line === 'packages:') {
      inPackages = true;
      continue;
    }
    if (/^\S/.test(line) && line.trim() !== '') {
      inPackages = false;
      continue;
    }
    if (!inPackages) continue;
    const match = line.match(/^  (?:'([^']+)'|([^:\s]+)):(?:\s|$)/);
    if (!match) continue;
    const key = (match[1] || match[2]).trim();
    const at = key.lastIndexOf('@');
    if (at > 0) lockNames.add(key.slice(0, at));
  }
} catch {
  // A missing lock file disables only lock-based scope validation.
}

for (const path of files) {
  if (!/^(?:package\.json|(?:apps|packages)\/(?:.+\/)?package\.json)$/.test(path)) continue;
  try {
    const pkg = JSON.parse(readFileSync(resolve(root, path), 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const dependencies = pkg[field];
      if (!dependencies || typeof dependencies !== 'object') continue;
      for (const [name, value] of Object.entries(dependencies)) {
        const spec = String(value);
        if (/^(?:git|github:|http:|https:|file:|link:)/.test(spec) || spec.includes('://')) {
          report(`product: ${path}: ${name} is installed from a source outside the registry (${spec})`);
        }
        const match = name.match(/^(@[^/]+)\//);
        if (match && !repoScopes.has(match[1]) && lockAvailable && !lockNames.has(name)) {
          report(`product: ${path}: ${name} has the scope ${match[1]}, which this repository does not declare and the lock file does not list`);
        }
      }
    }
  } catch {
    // Invalid package manifests have no dependency entries to inspect.
  }
}

const gitmodulesPath = resolve(root, '.gitmodules');
const submodules = [];
if (existsSync(gitmodulesPath)) {
  let current = null;
  const flush = () => {
    if (current && current.path) submodules.push(current);
    current = null;
  };
  try {
    const content = readFileSync(gitmodulesPath, 'utf8');
    for (const line of content.split(/\r?\n/)) {
      if (/^\s*\[submodule\s+/.test(line)) {
        flush();
        current = {};
        continue;
      }
      const pathMatch = line.match(/^\s*path\s*=\s*(.*?)\s*$/);
      if (pathMatch) {
        current ??= {};
        current.path = pathMatch[1];
      }
      const urlMatch = line.match(/^\s*url\s*=\s*(.*?)\s*$/);
      if (urlMatch) {
        current ??= {};
        current.url = urlMatch[1];
      }
    }
    flush();
  } catch {
    // An unreadable .gitmodules file has no parseable entries.
  }
}
if (submodules.length > 2) {
  for (const entry of submodules.slice(2)) {
    report(`product: .gitmodules: ${entry.path} is a third submodule`);
  }
}
for (const entry of submodules) {
  if (!entry.url?.startsWith('https://')) {
    report(`product: .gitmodules: ${entry.path} must use an https url`);
  }
}

const indexResult = git(['ls-files', '-s']);
for (const line of (indexResult.stdout || '').split('\n')) {
  const match = line.match(/^160000\s+\S+\s+\d+\t(.*)$/);
  if (match && !submodules.some((entry) => entry.path === match[1])) {
    report(`product: ${match[1]}: gitlink is not listed in .gitmodules`);
  }
}

for (const path of files) {
  if (path === 'scaffold.config.json' || path === '.setup-recovery' ||
      path.startsWith('tools/generators/')) {
    report(`product: ${path}: generator configuration`);
  }
}

const remoteResult = git(['remote', '-v']);
if (remoteResult.status === 0 && remoteResult.stdout) {
  const seen = new Set();
  for (const line of remoteResult.stdout.split(/\r?\n/)) {
    const match = line.match(/^([^\t]+)\t(.+) \((?:fetch|push)\)$/);
    if (!match) continue;
    const [, name, url] = match;
    if (name === 'origin') continue;
    const key = JSON.stringify([name, url]);
    if (seen.has(key)) continue;
    seen.add(key);
    report(`product: remote ${name} (${url}) is not a declared remote; only origin may exist`);
  }
}

for (const path of files) {
  const match = path.match(/^tools\/([^/]+)\/product-check\.mjs$/);
  if (!match || path === 'tools/workspace/product.mjs') continue;
  const result = spawnSync(process.execPath, [resolve(root, path), '--root', root], {
    cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  if (result.status !== 0) {
    report(`product: ${path} failed`);
    const stderr = result.stderr || '';
    const lines = stderr.split(/\r?\n/);
    if (lines[lines.length - 1] === '') lines.pop();
    for (const line of lines) console.error(`  ${line}`);
  }
}

if (violations.length === 0) {
  console.log('product: all rules hold');
  process.exitCode = 0;
} else {
  process.exitCode = 1;
}
