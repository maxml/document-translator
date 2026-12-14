import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/product.mjs');

// A Ukrainian word, written with escapes so that this file holds no text of another script.
const UK = String.fromCodePoint(0x41f, 0x440, 0x438, 0x432, 0x456, 0x442);

const gitmodules =`[submodule "vendor/pdf-engine"]
\tpath = vendor/pdf-engine
\turl = https://example.com/engine.git
[submodule "tools/archify"]
\tpath = tools/archify
\turl = https://example.com/archify.git
`;

function baseFiles() {
  return {
    '.gitmodules': gitmodules,
    'package.json': JSON.stringify({ name: 'fixture', private: true }),
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n  '@types/node@26.0.0': {}\n  zod@4.0.0: {}\n",
    'apps/api/package.json': JSON.stringify({
      name: 'api',
      dependencies: { '@fixture/shared': 'workspace:^1.0.0', zod: '^4.0.0', '@types/node': '^26.0.0' },
    }),
    'packages/shared/package.json': JSON.stringify({ name: '@fixture/shared', version: '1.0.0' }),
    'apps/api/src/index.ts': '// the entry point\nexport const x = 1;\n',
    'docs/sample-paths/DT-001.json': JSON.stringify({ paths: ['docs/backlog/', 'apps/web/messages.json'] }),
    'docs/backlog/DT-001-x.md': `${UK}\n`,
    'apps/web/messages.json': `{"title": "${UK}"}\n`,
  };
}

function git(dir, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
}

function withRepo(mutate, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'product-check-'));
  try {
    const files = baseFiles();
    mutate(files);
    git(dir, 'init', '-q');
    for (const [name, text] of Object.entries(files)) {
      if (text === null) continue;
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'fixture');
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(root) {
  const res = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
  return { ...res, text: `${res.stdout}${res.stderr}` };
}

test('the repository itself passes', () => {
  const res = run(repoRoot);
  expect(res.status).toBe(0);
});

test('the fixture passes: non-Latin text lives only under registered paths', () => {
  withRepo(() => {}, (dir) => {
    expect(run(dir).text).toBe('product: all rules hold\n');
  });
});

test('a Ukrainian sentence in a comment of apps/api fails and names the file and the line', () => {
  withRepo((f) => {
    f['apps/api/src/index.ts'] = `// the entry point\n// ${UK}\nexport const x = 1;\n`;
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('apps/api/src/index.ts:2');
  });
});

test('a fixture file with a Ukrainian sentence passes when a fragment lists it, and fails with the fragment removed', () => {
  withRepo((f) => {
    f['fixtures/sample.txt'] = `${UK}\n`;
    f['docs/sample-paths/DT-002.json'] = JSON.stringify({ paths: ['fixtures/sample.txt'] });
  }, (dir) => {
    expect(run(dir).text).toBe('product: all rules hold\n');
  });
  withRepo((f) => {
    f['fixtures/sample.txt'] = `${UK}\n`;
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('fixtures/sample.txt');
  });
});

test('a directory name is not an exemption: a folder called fixtures with no fragment fails', () => {
  withRepo((f) => {
    f['tests/fixtures/uk.md'] = `${UK}\n`;
  }, (dir) => {
    expect(run(dir).status).not.toBe(0);
  });
});

test('a binary file with non-Latin bytes is not read as text', () => {
  withRepo((f) => {
    f['apps/web/logo.bin'] = `abc\u0000${UK}\u0000`;
  }, (dir) => {
    expect(run(dir).text).toBe('product: all rules hold\n');
  });
});

test('a package of a foreign scope in a manifest fails and names the scope', () => {
  withRepo((f) => {
    f['apps/api/package.json'] = JSON.stringify({
      name: 'api',
      dependencies: { '@fixture/shared': 'workspace:^1.0.0', '@acme-private/kit': '^1.0.0' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('@acme-private');
    expect(res.text).toContain('apps/api/package.json');
  });
});

test('a dependency on a git or url source fails', () => {
  withRepo((f) => {
    f['apps/api/package.json'] = JSON.stringify({
      name: 'api',
      dependencies: { thing: 'github:someone/thing' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('thing');
  });
});

test('a third submodule fails', () => {
  withRepo((f) => {
    f['.gitmodules'] += '[submodule "vendor/other"]\n\tpath = vendor/other\n\turl = https://example.com/o.git\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('vendor/other');
  });
});

test('a submodule over ssh fails', () => {
  withRepo((f) => {
    f['.gitmodules'] = gitmodules.replace('https://example.com/engine.git', 'git@example.com:engine.git');
  }, (dir) => {
    expect(run(dir).status).not.toBe(0);
  });
});

test('a generator configuration file fails', () => {
  withRepo((f) => {
    f['scaffold.config.json'] = '{}\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('scaffold.config.json');
  });
});

test('every tools/*/product-check.mjs is run, and a failing one fails the check by name', () => {
  withRepo((f) => {
    f['tools/extra/product-check.mjs'] = "console.error('extra: a rule was broken');\nprocess.exit(1);\n";
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('tools/extra/product-check.mjs');
  });
  withRepo((f) => {
    f['tools/extra/product-check.mjs'] = 'process.exit(0);\n';
  }, (dir) => {
    expect(run(dir).text).toBe('product: all rules hold\n');
  });
});
