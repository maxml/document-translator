import { join } from 'node:path';
import { listDirectory, readTextFile } from './volume-driver';

export type SurfaceFailure = { code: string; file?: string };
export type SurfaceReport = { failures: SurfaceFailure[] };

const DRIVER = 'packages/storage/src/volume-driver.ts';
const STORAGE_DIR = 'packages/storage';
const STORAGE_PKG = '@nestjs/storage';
const FS_MODULES = new Set(['fs', 'node:fs', 'fs/promises', 'node:fs/promises', 'fs-extra', 'graceful-fs']);
const SKIP_PACKAGES = new Set(['packages/testing', 'packages/ui']);
// Test support (helpers, fixtures and their recorders) handles test files, not stored files.
const SKIP_DIRS = new Set(['node_modules', 'dist', 'testing', 'e2e', '__tests__', 'test', 'fixtures']);
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const SKIP_FILE = /(\.spec\.ts|\.test\.ts)$|^test-helpers\.ts$|^test-support\.ts$/;
// Architecture checks that read the repository's own source text, never a stored file. Named one by one.
const SOURCE_TREE_CHECKS = new Set(['packages/plans/src/surface.ts']);
const WORD = /[A-Za-z0-9_$]/;
const REGEX_AFTER = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'yield', 'await',
]);

type Tok = { k: 'id' | 'str' | 'lit' | 'p'; v: string };

const SIMPLE_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };

// The value of a string literal body: escapes are decoded, so `f\x73` and `f\u{73}` read as `fs`.
const decode = (raw: string): string => {  let out = '';
  let i = 0;
  while (i < raw.length) {
    const c = raw.charAt(i);
    if (c !== '\\') {
      out += c;
      i += 1;
      continue;
    }
    const e = raw.charAt(i + 1);
    const hex = (digits: string): string | null => (/^[0-9a-fA-F]+$/.test(digits) ? String.fromCodePoint(parseInt(digits, 16)) : null);
    let decoded: string | null = null;
    let used = 2;
    if (e === 'x') {
      decoded = hex(raw.slice(i + 2, i + 4));
      used = 4;
    } else if (e === 'u' && raw.charAt(i + 2) === '{') {
      const end = raw.indexOf('}', i + 3);
      decoded = end < 0 || end - i - 3 > 6 ? null : hex(raw.slice(i + 3, end));
      used = end - i + 1;
    } else if (e === 'u') {
      decoded = hex(raw.slice(i + 2, i + 6));
      used = 6;
    } else if (e === '\n') {
      decoded = '';
    } else {
      decoded = SIMPLE_ESCAPES[e] ?? e;
    }
    if (decoded === null) {
      // A malformed escape is a syntax error in real code; keep its text so nothing is hidden.
      out += c;
      i += 1;
    } else {
      out += decoded;
      i += used;
    }
  }
  return out;
};

// One pass over the text: comments vanish, string contents stay in one token,
// template and regex literals become opaque tokens.
const tokenize = (s: string): Tok[] => {
  const out: Tok[] = [];
  const subst: number[] = [];
  let depth = 0;
  let i = 0;

  // Scans template text up to its closing backtick (true) or to the next substitution (false).
  const template = (): boolean => {
    while (i < s.length) {
      const c = s.charAt(i);
      if (c === '\\') {
        i += 2;
      } else if (c === '`') {
        i += 1;
        return true;
      } else if (c === '$' && s.charAt(i + 1) === '{') {
        subst.push(depth);
        depth += 1;
        i += 2;
        return false;
      } else {
        i += 1;
      }
    }
    return false;
  };

  const regexAllowed = (): boolean => {
    const prev = out[out.length - 1];
    if (!prev) return true;
    if (prev.k === 'id') return REGEX_AFTER.has(prev.v);
    if (prev.k === 'p') return !')]}'.includes(prev.v);
    return false;
  };

  const regex = (): boolean => {
    let j = i + 1;
    let inClass = false;
    while (j < s.length) {
      const c = s.charAt(j);
      if (c === '\n') return false;
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) {
        i = j + 1;
        return true;
      }
      j += 1;
    }
    return false;
  };

  while (i < s.length) {
    const c = s.charAt(i);
    const n = s.charAt(i + 1);
    if (/\s/.test(c)) {
      i += 1;
    } else if (c === '/' && n === '/') {
      const e = s.indexOf('\n', i);
      i = e < 0 ? s.length : e;
    } else if (c === '/' && n === '*') {
      const e = s.indexOf('*/', i + 2);
      i = e < 0 ? s.length : e + 2;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < s.length && s.charAt(j) !== c) j += s.charAt(j) === '\\' ? 2 : 1;
      out.push({ k: 'str', v: decode(s.slice(i + 1, j)) });
      i = j + 1;
    } else if (c === '`') {
      const start = i + 1;
      i += 1;
      const closed = template();
      // A template with no substitution is a plain string; one with a substitution is opaque.
      out.push(closed ? { k: 'str', v: decode(s.slice(start, i - 1)) } : { k: 'lit', v: '' });
    } else if (WORD.test(c)) {
      let j = i;
      while (WORD.test(s.charAt(j))) j += 1;
      out.push({ k: 'id', v: s.slice(i, j) });
      i = j;
    } else if (c === '/' && regexAllowed() && regex()) {
      out.push({ k: 'lit', v: '' });
    } else if (c === '}') {
      depth -= 1;
      i += 1;
      if (subst.length > 0 && subst[subst.length - 1] === depth) {
        subst.pop();
        template();
      } else {
        out.push({ k: 'p', v: c });
      }
    } else {
      if (c === '{') depth += 1;
      out.push({ k: 'p', v: c });
      i += 1;
    }
  };
  return out;
};

// Specifier of an import or export clause that starts at token index `at`.
const clauseSpecifier = (t: Tok[], at: number): string | null => {
  let j = at;
  while (j < t.length) {
    const x = t[j];
    if (x && (x.k === 'id' || (x.k === 'p' && '{},*'.includes(x.v)))) j += 1;
    else break;
  }
  const x = t[j];
  const prev = t[j - 1];
  if (!x || x.k !== 'str') return null;
  return j === at || (prev?.k === 'id' && prev.v === 'from') ? x.v : null;
};

export const moduleSpecifiers = (text: string): string[] => {
  const t = tokenize(text);
  const found: string[] = [];
  t.forEach((tok, n) => {
    if (tok.k !== 'id') return;
    const a = t[n + 1];
    const b = t[n + 2];
    const call = a?.k === 'p' && a.v === '(' && b?.k === 'str';
    if (tok.v === 'import' || tok.v === 'export') {
      if (tok.v === 'import' && call && b) {
        found.push(b.v);
        return;
      }
      if (a?.k === 'p' && a.v === '.') return;
      if (a?.k === 'id' && a.v === 'type' && !(b?.k === 'id' && b.v === 'from')) return;
      const spec = clauseSpecifier(t, n + 1);
      if (spec !== null) found.push(spec);
    } else if (tok.v === 'require' && call && b) {
      found.push(b.v);
    } else if (tok.v === 'getBuiltinModule' && call && b && t[n - 1]?.v === '.') {
      found.push(b.v);
    }
  });
  return found;
};

const isStorage = (spec: string): boolean => spec === STORAGE_PKG || spec.startsWith(`${STORAGE_PKG}/`);

const listsStorage = (text: string | null, fields: string[]): boolean => {
  if (text === null) return false;
  try {
    const manifest: unknown = JSON.parse(text);
    return fields.some((field) => {
      const section = (manifest as Record<string, unknown> | null)?.[field];
      return typeof section === 'object' && section !== null && STORAGE_PKG in section;
    });
  } catch {
    return false;
  }
};

const childDirs = async (root: string, group: string): Promise<string[]> => {
  const entries = await listDirectory(join(root, group));
  return entries
    .filter((e) => e.isDirectory)
    .map((e) => `${group}/${e.name}`)
    .sort();
};

const walkSources = async (root: string, rel: string): Promise<string[]> => {
  const out: string[] = [];
  for (const e of await listDirectory(join(root, rel))) {
    if (e.isDirectory) {
      if (!SKIP_DIRS.has(e.name)) out.push(...(await walkSources(root, `${rel}/${e.name}`)));
    } else if (SOURCE.test(e.name) && !SKIP_FILE.test(e.name)) {
      out.push(`${rel}/${e.name}`);
    }
  }
  return out;
};

export const checkStorageSurface = async (options: { root: string }): Promise<SurfaceReport> => {
  const { root } = options;
  const failures: SurfaceFailure[] = [];
  const fail = (code: string, file?: string): void => {
    failures.push(file === undefined ? { code } : { code, file });
  };

  const workspaces = [...(await childDirs(root, 'apps')), ...(await childDirs(root, 'packages'))];
  const scanned: string[] = [];
  for (const dir of workspaces) {
    if (!SKIP_PACKAGES.has(dir)) scanned.push(...(await walkSources(root, `${dir}/src`)));
  }

  for (const rel of scanned) {
    const text = await readTextFile(join(root, rel));
    if (text === null) continue;
    const specs = moduleSpecifiers(text);
    if (rel !== DRIVER && !SOURCE_TREE_CHECKS.has(rel) && specs.some((s) => FS_MODULES.has(s))) fail('fs_outside_driver', rel);
    if (!rel.startsWith(`${STORAGE_DIR}/src/`) && specs.some(isStorage)) fail('storage_package_outside', rel);
  }

  const driver = await readTextFile(join(root, DRIVER));
  if (driver === null) fail('driver_missing', DRIVER);
  else if (!moduleSpecifiers(driver).some(isStorage)) fail('driver_not_on_storage_package', DRIVER);

  const ownManifest = `${STORAGE_DIR}/package.json`;
  if (!listsStorage(await readTextFile(join(root, ownManifest)), ['dependencies'])) {
    fail('storage_package_not_declared', ownManifest);
  }

  for (const dir of workspaces) {
    if (dir === STORAGE_DIR) continue;
    const manifest = `${dir}/package.json`;
    if (listsStorage(await readTextFile(join(root, manifest)), ['dependencies', 'devDependencies'])) {
      fail('storage_package_declared_elsewhere', manifest);
    }
  }

  return { failures };
};
