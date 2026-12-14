// Shared by check.mjs, build.mjs and the page renderer (apps/web/src/test/prototype/pages.test.tsx).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PROTO = 'docs/design/prototype';

export function walk(root, rel, keep) {
  const out = [];
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return out;
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next') continue;
    const child = path.posix.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...walk(root, child, keep));
    else if (keep(child)) out.push(child);
  }
  return out.sort();
}

export const isTest = (f) => /\.(test|spec)\.tsx?$/.test(f) || f.includes('/test/') || f.includes('/e2e/');

/** The files of the application that render or route a screen: everything under apps/web/{src,app,lib} but its tests. */
export function productFiles(root) {
  return ['apps/web/src', 'apps/web/app', 'apps/web/lib'].flatMap((d) =>
    walk(root, d, (f) => /\.(ts|tsx|jsx|js|mjs|css)$/.test(f) && !isTest(f) && !f.endsWith('.d.ts')),
  );
}

export const stripComments = (s) =>
  s
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .filter((l) => !l.trim().startsWith('//'))
    .join('\n');
export const collapse = (s) => s.replace(/\s+/g, ' ').trim();

/** A hash of the product files with comments and layout removed, so a rename of a button or a new route changes it. */
export function productHash(root) {
  const h = crypto.createHash('sha256');
  for (const f of productFiles(root)) {
    h.update(`${f}\n${collapse(stripComments(fs.readFileSync(path.join(root, f), 'utf8')))}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

export const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

export const pageName = (screen, state) => `${screen}--${state}.html`;
