import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TOOLS_DIR = fileURLToPath(new URL('.', import.meta.url)).replace(/[\\/]$/, '');
export const FIXTURE_DENY_LIST = path.join(TOOLS_DIR, 'fixtures', 'deny-list.txt');
export const TERMS = {
  path: '/srv/zzfixture-author/work',
  name: 'zzfixture-codename',
  regexy: 'zz.fix+term(1)',
  commented: 'commentedterm-zq',
};
export const gateEnv = { ENTRY_DENY_LIST: FIXTURE_DENY_LIST };

const trees = [];

export function writeFiles(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, ...name.split('/'));
    if (content === null) {
      fs.rmSync(target, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

export function makeTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adr-test-'));
  trees.push(dir);
  writeFiles(dir, files);
  return dir;
}

export function cleanupTrees() {
  for (const dir of trees) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  trees.length = 0;
}

export function copyToolsDir() {
  const root = makeTree({});
  const destination = path.join(root, 'tools', 'adr');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.cpSync(TOOLS_DIR, destination, {
    recursive: true,
    filter(source) {
      const name = path.basename(source);
      return !name.endsWith('.spec.mjs') && name !== 'fixtures'
        && name !== 'testkit.mjs' && name !== 'records-fixture.mjs';
    },
  });
  return root;
}

export function runTool(tool, args = [], opts = {}) {
  const toolPath = path.isAbsolute(tool) ? tool : path.join(TOOLS_DIR, tool);
  const env = { ...process.env };
  delete env.ENTRY_DENY_LIST;
  Object.assign(env, opts.env);
  const r = spawnSync(process.execPath, [toolPath, ...args], {
    cwd: opts.cwd ?? process.cwd(), env, encoding: 'utf8', timeout: 60000,
  });
  const stdout = r.stdout ?? '';
  let json = null;
  try {
    json = JSON.parse(stdout);
  } catch { /* stdout is not JSON. */ }
  return { code: r.status, signal: r.signal, stdout, stderr: r.stderr ?? '', json };
}

export function git(dir, ...args) {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 'fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  };
  const r = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${r.stderr ?? ''}`);
  }
  return r.stdout;
}

export function gitInit(dir) { git(dir, 'init', '-q', '-b', 'main'); }

export function commitAll(dir, message = 'fixture commit') {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', message);
  return git(dir, 'rev-parse', 'HEAD').trim();
}
