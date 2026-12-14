// Creates the same three-package workspace under three options (Nx, plain npm workspaces, Turborepo) and prints, per
// option: whether a forbidden import between packages fails a check, how many packages are tested after a change to
// one leaf package, and the time of a second build with nothing changed.
// Packages: core and util (two leaves) and app (imports both). The rule: util may use nothing, in particular not core.
// Usage: node measure.mjs [--without-rule]   (the second form removes the boundary rule from the Nx option: the mutation)
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, 'work');
const withoutRule = process.argv.includes('--without-rule');
const load = () => loadavg()[0].toFixed(2);

const DEV = {
  typescript: '6.0.3',
  eslint: '10.17.0',
  '@eslint/js': '10.0.0',
  'typescript-eslint': '8.75.0',
  '@typescript-eslint/parser': '8.75.0',
  'eslint-config-prettier': '10.2.0',
};
const NX_DEV = { ...DEV, nx: '24.1.1', '@nx/eslint-plugin': '24.1.1' };
const PLAIN_DEV = DEV;
const TURBO_DEV = { typescript: '6.0.3', turbo: '2.11.14' };

function put(root, rel, content) {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
}

function run(cwd, command, args, env = {}) {
  const t0 = process.hrtime.bigint();
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_TUI: 'false', TURBO_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CI: '1', ...env },
  });
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  return { status: result.status, seconds, text: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

const git = (cwd, ...args) => run(cwd, 'git', ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', ...args]);

function packageFiles(root, tags, option) {
  const specs = [
    { name: 'core', needs: [], layer: 'core', body: 'export function base(): number {\n  return 1;\n}\n' },
    { name: 'util', needs: [], layer: 'util', body: 'export function util(): number {\n  return 10;\n}\n' },
    { name: 'app', needs: ['core', 'util'], layer: 'app', body: "import { base } from '@probe/core';\nimport { util } from '@probe/util';\n\nexport function app(): number {\n  return base() + util();\n}\n" },
  ];
  for (const spec of specs) {
    const manifest = {
      name: `@probe/${spec.name}`,
      version: '0.0.0',
      private: true,
      type: 'module',
      exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
      scripts: { build: 'tsc -p tsconfig.json', test: 'node --test' },
      dependencies: Object.fromEntries(spec.needs.map((need) => [`@probe/${need}`, '*'])),
    };
    if (option === 'nx') manifest.nx = { tags: [`layer:${spec.layer}`], targets: { build: { outputs: ['{projectRoot}/dist'] } } };
    put(root, `packages/${spec.name}/package.json`, manifest);
    put(root, `packages/${spec.name}/tsconfig.json`, {
      compilerOptions: { target: 'es2022', module: 'nodenext', moduleResolution: 'nodenext', declaration: true, outDir: 'dist', rootDir: 'src', strict: true, skipLibCheck: true, types: [] },
      include: ['src'],
    });
    put(root, `packages/${spec.name}/src/index.ts`, spec.body);
    put(root, `packages/${spec.name}/test/index.test.mjs`, `import test from 'node:test';\nimport assert from 'node:assert';\nimport * as mod from '../dist/index.js';\n\ntest('${spec.name} exports a function', () => {\n  assert.equal(typeof Object.values(mod)[0], 'function');\n});\n`);
    if (option === 'turbo') put(root, `packages/${spec.name}/turbo.json`, { extends: ['//'], tags: [spec.layer] });
  }
}

const ESLINT_NX = `import nx from '@nx/eslint-plugin';
import tseslint from 'typescript-eslint';

export default [
  {
    files: ['packages/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@nx': nx },
    rules: {
${withoutRule ? '' : `      '@nx/enforce-module-boundaries': ['error', {
        enforceBuildableLibDependency: false,
        allow: [],
        depConstraints: [
          { sourceTag: 'layer:app', onlyDependOnLibsWithTags: ['layer:core', 'layer:util'] },
          { sourceTag: 'layer:util', onlyDependOnLibsWithTags: [] },
          { sourceTag: 'layer:core', onlyDependOnLibsWithTags: [] },
        ],
      }],`}
    },
  },
];
`;

const ESLINT_PLAIN = `import tseslint from 'typescript-eslint';

// Plain workspaces have no boundary check of their own; this is the hand-written rule one would add.
export default [
  {
    files: ['packages/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
  },
  {
    files: ['packages/util/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['@probe/core', '@probe/core/*'] }] },
  },
];
`;

function createWorkspace(option) {
  const root = path.join(work, option);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const base = { name: `probe-${option}`, private: true, version: '0.0.0', type: 'module' };
  if (option === 'nx') {
    put(root, 'package.json', { ...base, workspaces: ['packages/*'], devDependencies: NX_DEV });
    put(root, 'nx.json', {
      targetDefaults: {
        build: { dependsOn: ['^build'], cache: true },
        test: { dependsOn: ['build'], cache: true },
      },
    });
    put(root, 'eslint.config.mjs', ESLINT_NX);
  } else if (option === 'plain') {
    put(root, 'package.json', { ...base, workspaces: ['packages/core', 'packages/util', 'packages/app'], devDependencies: PLAIN_DEV });
    put(root, 'eslint.config.mjs', ESLINT_PLAIN);
  } else {
    put(root, 'package.json', { ...base, packageManager: 'npm@11.12.1', workspaces: ['packages/*'], devDependencies: TURBO_DEV });
    put(root, 'turbo.json', {
      $schema: 'https://turborepo.dev/schema.json',
      tasks: { build: { dependsOn: ['^build'], outputs: ['dist/**'] }, test: { dependsOn: ['build'] } },
      boundaries: {
        tags: {
          app: { dependencies: { allow: ['core', 'util'] } },
          util: { dependencies: { deny: ['core', 'app'] } },
          core: { dependencies: { deny: ['util', 'app'] } },
        },
      },
    });
  }
  put(root, '.gitignore', 'node_modules\ndist\n.nx\n.turbo\n');
  packageFiles(root, null, option);
  return root;
}

const out = (option, line) => console.log(`${option}: ${line}`);

function countTested(text) {
  // Lines such as "> @probe/core@0.0.0 test" (npm) or "@probe/core:test:" (Turborepo) or "nx run @probe/core:test" (Nx).
  const found = new Set();
  const plain = text.replace(/\u001b\[[0-9;]*m/g, '');
  for (const match of plain.matchAll(/(?:nx run |^> |^)(@probe\/[a-z]+)(?:@[\d.]+ |:)test\b/gm)) found.add(match[1]);
  return found;
}

function measure(option) {
  const root = createWorkspace(option);
  const install = run(root, 'npm', ['install', '--no-audit', '--no-fund']);
  if (install.status !== 0) throw new Error(`${option}: npm install failed\n${install.text.slice(-1500)}`);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');

  const cmds = {
    nx: { build: ['npx', 'nx', 'run-many', '-t', 'build'], tested: ['npx', 'nx', 'affected', '-t', 'test', '--base=HEAD~1', '--head=HEAD', '--output-style=static'], check: ['npx', 'eslint', 'packages'] },
    plain: { build: ['npm', 'run', 'build', '--workspaces'], tested: ['npm', 'test', '--workspaces'], check: ['npm', 'run', 'check', '--workspaces', '--if-present'] },
    turbo: { build: ['npx', 'turbo', 'run', 'build'], tested: ['npx', 'turbo', 'run', 'test', '--filter=...[HEAD~1]'], check: ['npx', 'turbo', 'boundaries'] },
  }[option];

  // 1. First build. The boundary check resolves a package import through its built output, so it runs after a build.
  const first = run(root, cmds.build[0], cmds.build.slice(1));
  if (first.status !== 0) throw new Error(`${option}: first build failed\n${first.text.slice(-1500)}`);

  // 2. The forbidden import: util, which may use nothing, declares and imports core.
  // Exit 1 is a finding. Any other non-zero exit is a broken tool or configuration and must not count as a finding.
  const verdict = (result, label) => {
    if (result.status !== 0 && result.status !== 1) throw new Error(`${option}: ${label} broke with exit ${result.status}\n${result.text.slice(-1200)}`);
  };
  const clean = run(root, cmds.check[0], cmds.check.slice(1));
  if (clean.status !== 0) throw new Error(`${option}: the check fails on the clean workspace, so a failure with the import would prove nothing\n${clean.text.slice(-1200)}`);
  out(option, `check on the clean workspace (${cmds.check.join(' ')}): exit ${clean.status}`);
  put(root, 'packages/util/src/forbidden.ts', "import { base } from '@probe/core';\n\nexport const forbidden: number = base();\n");
  const manifestPath = path.join(root, 'packages/util/package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.dependencies['@probe/core'] = '*';
  put(root, 'packages/util/package.json', manifest);
  const check = run(root, cmds.check[0], cmds.check.slice(1));
  verdict(check, 'check');
  out(option, `forbidden import of core from util, check (${cmds.check.join(' ')}): ${check.status === 0 ? 'passes' : 'fails'} with exit ${check.status}, fails a check: ${check.status === 0 ? 'no' : 'yes'}`);
  if (option === 'plain') {
    const hand = run(root, 'npx', ['eslint', 'packages']);
    verdict(hand, 'hand-written rule');
    out(option, `forbidden import of core from util, with a hand-written ESLint rule added (npx eslint packages): exit ${hand.status}, fails a check: ${hand.status === 0 ? 'no' : 'yes'}`);
  }
  git(root, 'checkout', '-q', '--', '.');
  rmSync(path.join(root, 'packages/util/src/forbidden.ts'));

  // 3. Second build with nothing changed.
  const before = load();
  const second = run(root, cmds.build[0], cmds.build.slice(1));
  if (second.status !== 0) throw new Error(`${option}: second build failed\n${second.text.slice(-1500)}`);
  out(option, `first build ${first.seconds.toFixed(1)} seconds, second build with nothing changed ${second.seconds.toFixed(1)} seconds, load average ${before} before the second build and ${load()} after`);

  // 4. A change to the leaf package, committed, then the tests that run.
  put(root, 'packages/core/src/index.ts', 'export function base(): number {\n  return 2;\n}\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change the leaf');
  const tested = run(root, cmds.tested[0], cmds.tested.slice(1));
  if (tested.status !== 0) throw new Error(`${option}: test run failed\n${tested.text.slice(-1500)}`);
  const names = [...countTested(tested.text)].sort();
  if (names.length === 0) throw new Error(`${option}: no test run could be read from the output\n${tested.text.slice(-1500)}`);
  out(option, `after a change to core, packages tested: ${names.length} (${names.join(', ')})`);
}

console.log(`probe monorepo${withoutRule ? ' (mutation: boundary rule removed from the Nx option)' : ''}, node ${process.version}, load average ${load()} at start`);
mkdirSync(work, { recursive: true });
const wanted = withoutRule ? ['nx'] : ['nx', 'plain', 'turbo'];
let failed = false;
for (const option of wanted) {
  try {
    measure(option);
  } catch (error) {
    failed = true;
    console.log(`FAILED: ${error.message}`);
  }
}
console.log(`finished, load average ${load()}`);
process.exitCode = failed ? 1 : 0;
