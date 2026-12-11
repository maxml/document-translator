import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { findNamedColors } from './named-colors.ts';

export interface RawColor {
  line: number;
  value: string;
}

export interface RawColorInFile extends RawColor {
  file: string;
}

const HEX_COLOR = /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z_-])/g;

const COLOR_FUNCS = 'rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch';
const FUNC_CALL = new RegExp(`(?<![0-9a-zA-Z_-])(${COLOR_FUNCS})\\s*\\(`, 'gi');

function findRawColors(source: string): RawColor[] {
  const matches: Array<{ index: number; text: string }> = [];

  let m: RegExpExecArray | null;
  HEX_COLOR.lastIndex = 0;
  while ((m = HEX_COLOR.exec(source)) !== null) {
    matches.push({ index: m.index, text: m[0] });
  }

  FUNC_CALL.lastIndex = 0;
  while ((m = FUNC_CALL.exec(source)) !== null) {
    matches.push({ index: m.index, text: m[0] });
  }

  matches.sort((a, b) => a.index - b.index);

  const results: RawColor[] = [];
  for (const match of matches) {
    let line = 1;
    for (let i = 0; i < match.index; i++) {
      if (source.charCodeAt(i) === 10) line++;
    }
    results.push({ line, value: match.text });
  }

  return [...results, ...findNamedColors(source)].sort((a, b) => a.line - b.line);
}

const SKIPPED_DIRS = new Set(['node_modules', 'fonts', 'dist', 'coverage', '.git']);

// Every file the package can ship is read except the binary ones: a colour in a .jsx, .mts or .svg
// file counts as much as one in a .tsx file.
const BINARY_EXTENSIONS = new Set(
  [
    '.woff',
    '.woff2',
    '.ttf',
    '.otf',
    '.eot',
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.avif',
  ].concat(['.ico', '.pdf', '.zip', '.gz', '.map']),
);

function isSkippedFile(path: string): boolean {
  const base = path.split('/').pop() ?? path;

  if (path === 'src/tokens/tokens.ts') return true;
  if (path === 'src/styles.css') return true;
  if (path === 'src/named-colors.ts') return true;
  if (base.includes('.spec.') || base.includes('.test.')) return true;

  return false;
}

function shouldCheckFile(path: string): boolean {
  if (isSkippedFile(path)) return false;

  const base = path.split('/').pop() ?? path;
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.')).toLowerCase() : '';
  return !BINARY_EXTENSIONS.has(ext);
}

function scanDirectory(dir: string, root: string, results: RawColorInFile[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }

  entries.sort();

  for (const entry of entries) {
    const fullPath = join(dir, entry);
    let st;
    try {
      st = statSync(fullPath);
    } catch {
      continue;
    }

    if (st.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry)) {
        scanDirectory(fullPath, root, results);
      }
      continue;
    }

    if (!st.isFile()) continue;

    let relative = fullPath.slice(root.length).replace(/\\/g, '/');
    if (relative.startsWith('/')) relative = relative.slice(1);

    if (!shouldCheckFile(relative)) continue;

    let content: string;
    try {
      content = readFileSync(fullPath, 'utf-8');
    } catch {
      continue;
    }

    const colors = findRawColors(content);
    for (const color of colors) {
      results.push({ ...color, file: relative });
    }
  }
}

function scanPackage(root: string): RawColorInFile[] {
  const results: RawColorInFile[] = [];
  scanDirectory(root, root, results);
  results.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    return a.value.localeCompare(b.value);
  });
  return results;
}

export { findRawColors, scanPackage };
