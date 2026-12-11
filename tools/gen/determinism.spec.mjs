import { test, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONVENTIONS } from './conventions.mjs';
import { cleanup, copyOfRepo, gen, tmpRepo, write } from './testkit.mjs';

const fixturePath = (pattern, name) => pattern.replace(/\{[^}]+\}/g, name);

function snapshot(dir, sub = '', out = {}) {
  for (const name of readdirSync(join(dir, sub)).sort()) {
    if (name === '.git') continue;
    const path = sub ? `${sub}/${name}` : name;
    if (statSync(join(dir, path)).isDirectory()) snapshot(dir, path, out);
    else out[path] = readFileSync(join(dir, path), 'utf8');
  }
  return out;
}

// Entries of every convention, fragments of both documents, a catalogue with its messages and a draft.
function fixtureFiles() {
  const files = {};
  for (const name of ['alpha', 'beta', 'gamma']) {
    for (const convention of CONVENTIONS) {
      const order = name.length * 10 + name.charCodeAt(0);
      files[fixturePath(convention.pattern, `zz-${name}`)] = convention.ordered
        ? `export const order = ${order};\n`
        : 'export const value = 1;\n';
    }
  }
  files['docs/decisions/DT-201.md'] = 'section: Numbers\n\n### Two hundred one\n\nText.\n';
  files['docs/decisions/DT-200.md'] = 'section: Numbers\n\n### Two hundred\n\nText.\n';
  files['docs/prompts/DT-200.md'] = 'section: What I delegated\n\n### A delegation\n\nDelegated.\n';
  files['packages/shared-types/src/errors/zz-alpha.ts'] =
    'export const alphaErrors = { alpha_one: { status: 400 }, alpha_two: { status: 404 } };\n';
  files['packages/shared-types/src/errors/zz-alpha.messages.json'] = JSON.stringify({
    alpha_two: { message: 'Two.', next_step: 'Do two.' },
    alpha_one: { message: 'One.', next_step: 'Do one.' },
  });
  for (const name of ['beta', 'gamma']) {
    const base = `packages/shared-types/src/errors/zz-${name}`;
    files[`${base}.ts`] = `export const errors = { ${name}_one: { status: 400 } };\n`;
    files[`${base}.messages.json`] = JSON.stringify({
      [`${name}_one`]: { message: 'One.', next_step: 'Do one.' },
    });
  }
  files['docs/design/messages.draft.json'] = JSON.stringify({
    draft_only: { message: 'Draft.', next_step: 'Wait.' },
  });
  return files;
}

test('generation is stable across runs and file creation order', () => {
  const files = fixtureFiles();
  const forward = copyOfRepo();
  const backward = copyOfRepo();
  try {
    for (const [path, text] of Object.entries(files)) write(forward, path, text);
    for (const [path, text] of Object.entries(files).reverse()) write(backward, path, text);

    expect(gen('all.mjs', forward).status).toBe(0);
    const first = snapshot(forward);
    expect(gen('all.mjs', forward).status).toBe(0);
    expect(snapshot(forward)).toEqual(first);
    expect(gen('all.mjs', forward, '--check').status).toBe(0);

    expect(gen('all.mjs', backward).status).toBe(0);
    expect(snapshot(backward)).toEqual(first);

    // The run did produce the outputs this test compares.
    expect(first['docs/design/messages.json']).toContain('draft_only');
    expect(first['apps/api/src/generated/modules.ts']).toContain('zz-gamma');
    expect(first['DECISIONS.md'].indexOf('Two hundred\n')).toBeLessThan(
      first['DECISIONS.md'].indexOf('Two hundred one'),
    );
  } finally {
    cleanup(forward);
    cleanup(backward);
  }
});

test('the generators do not depend on the locale sort of file names', () => {
  const dir = tmpRepo({
    'apps/web/src/Zeta/nav.ts': 'export {};\n',
    'apps/web/src/alpha/nav.ts': 'export {};\n',
    'apps/web/src/Beta/nav.ts': 'export {};\n',
  });
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
    const text = readFileSync(join(dir, 'apps/web/src/generated/nav.ts'), 'utf8');
    const order = ['Beta', 'Zeta', 'alpha'].map((name) => text.indexOf(`id: '${name}'`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
  } finally {
    cleanup(dir);
  }
});
