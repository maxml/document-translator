import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/check.mjs');

const ticket = (id, owns) => `---\nid: ${id}\nowns: [${owns.join(', ')}]\n---\n## Goal\n\ntext\n`;

function baseFiles() {
  return {
    'docs/Stark_Future_SE_Assessment.md': 'brief\n',
    'docs/backlog/DT-001-bootstrap.md': ticket('DT-001', ['docs/decisions/DT-001.md', 'docs/sample-paths/DT-001.json', 'apps/**']),
    'docs/backlog/DT-094-documents.md': ticket('DT-094', ['docs/README.md', 'docs/guide/**', 'memory/**']),
    'docs/decisions/DT-001.md': 'decision\n',
    'docs/sample-paths/DT-001.json': '{"paths":["docs/backlog/"]}\n',
  };
}

function git(dir, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}

function withRepo(mutate, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'docs-check-'));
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

function run(root, ...args) {
  const res = spawnSync(process.execPath, [script, '--documents', '--root', root, ...args], { encoding: 'utf8' });
  return { ...res, text: `${res.stdout}${res.stderr}` };
}

test('the repository itself passes, backlog included', () => {
  const res = run(repoRoot);
  expect(res.status).toBe(0);
});

test('the fixture with a backlog, the assessment, a decision and a fragment passes', () => {
  withRepo(() => {}, (dir) => {
    expect(run(dir).status).toBe(0);
  });
});

test('a document no ticket owns fails and names the path', () => {
  withRepo((f) => {
    f['docs/guide.md'] = 'guide\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('docs/guide.md');
  });
});

test('a document that matches the owns list of another ticket passes', () => {
  withRepo((f) => {
    f['docs/guide/intro.md'] = 'intro\n';
  }, (dir) => {
    expect(run(dir).status).toBe(0);
  });
});

test('a decision of a ticket that is not in the backlog fails', () => {
  withRepo((f) => {
    f['docs/decisions/DT-777.md'] = 'x\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('docs/decisions/DT-777.md');
  });
});

test('a file under memory fails while the decision of DT-094 does not exist', () => {
  withRepo((f) => {
    f['memory/note.md'] = 'x\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('memory/note.md');
  });
});

test('a file under memory passes once docs/decisions/DT-094.md exists', () => {
  withRepo((f) => {
    f['memory/note.md'] = 'x\n';
    f['docs/decisions/DT-094.md'] = 'x\n';
  }, (dir) => {
    expect(run(dir).status).toBe(0);
  });
});

test('--history finds a path that was added and later deleted', () => {
  withRepo(() => {}, (dir) => {
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs/old-notes.md'), 'x\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'add');
    git(dir, 'rm', '-q', 'docs/old-notes.md');
    git(dir, 'commit', '-q', '-m', 'remove');
    expect(run(dir).status).toBe(0);
    const res = run(dir, '--history');
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('docs/old-notes.md');
  });
});

test('--history passes on a clean full history and prints a count', () => {
  withRepo(() => {}, (dir) => {
    const res = run(dir, '--history');
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/history: \d+ paths/);
  });
});

test('--history refuses a shallow clone', () => {
  withRepo(() => {}, (dir) => {
    const shallow = mkdtempSync(join(tmpdir(), 'docs-shallow-'));
    try {
      const res0 = spawnSync('git', ['clone', '-q', '--depth', '1', `file://${dir}`, join(shallow, 'c')], { encoding: 'utf8' });
      expect(res0.status).toBe(0);
      const res = run(join(shallow, 'c'), '--history');
      expect(res.status).not.toBe(0);
      expect(res.text.toLowerCase()).toContain('shallow');
    } finally {
      rmSync(shallow, { recursive: true, force: true });
    }
  });
});
