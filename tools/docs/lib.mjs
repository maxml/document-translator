import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST = /^(- |\* |\d+\. )/;
const LINK = /\[([^\]]*)\]\(\s*([^\s)]*)(?:\s+("[^"]*"|'[^']*'))?\s*\)/g;
const SKIP_DIRS = new Set(['node_modules', '.git']);

function classify(line) {
  if (line.trim() === '') return 'blank';
  if (FENCE.test(line)) return 'fence';
  if (HEADING.test(line)) return 'heading';
  if (line.startsWith('|')) return 'table';
  return LIST.test(line) ? 'list' : 'paragraph';
}

function closesFence(line, marker) {
  return line.trim().startsWith(marker) && /^(`+|~+)$/.test(line.trim());
}

function fenceLines(text) {
  const set = new Set();
  for (const b of parseBlocks(text)) {
    if (b.type === 'fence') for (let n = b.line; n < b.line + b.lines; n++) set.add(n);
  }
  return set;
}

// Absolute directory of this file.
export const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));

// True when the running script is the file of metaUrl.
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
}

// Parses argv into { root, flags }, or null for an unknown argument or a missing value.
export function parseArgs(argv, allowedFlags) {
  let root = process.cwd();
  const flags = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') {
      const value = argv[i + 1];
      if (value === undefined || value === '' || value.startsWith('--')) return null;
      root = value;
      i++;
    } else if (allowedFlags.includes(arg)) {
      flags.add(arg);
    } else {
      return null;
    }
  }
  return { root: path.resolve(root), flags };
}

// Reads a file as a string, or null when it cannot be read.
export function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// True when the path exists.
export function exists(file) { return fs.existsSync(file); }

// Parses a JSON file; null when missing, throws an error naming the file on invalid JSON.
export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try { return JSON.parse(text); } catch (err) { throw new Error(`invalid JSON in ${file}: ${err.message}`); }
}

// Reads a JSON config that lives next to this file; throws when missing.
export function toolConfig(name) {
  const value = readJson(path.join(TOOLS_DIR, name));
  if (value === null) throw new Error(`missing tool config: ${name}`);
  return value;
}

// Sorted files under root/dir, relative to root; skips node_modules and .git.
export function listFiles(root, dir) {
  let start = path.posix.normalize(dir.split(path.sep).join('/') || '.').replace(/\/+$/, '');
  if (start === '.') start = '';
  if (!fs.statSync(path.join(root, start), { throwIfNoEntry: false })?.isDirectory()) return [];
  const out = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(child);
      } else if (entry.isFile()) {
        out.push(child);
      }
    }
  };
  walk(start);
  return out.sort();
}

// True when docs/decisions/<ticket>.md exists under root.
export function decisionExists(root, ticket) {
  return exists(path.join(root, 'docs', 'decisions', `${ticket}.md`));
}

// Splits Markdown into ordered blocks: heading, fence, table, list, paragraph.
export function parseBlocks(text) {
  const all = text.split(/\r?\n/);
  if (all[all.length - 1] === '') all.pop();
  const blocks = [];
  let i = 0;
  while (i < all.length) {
    const type = classify(all[i]);
    if (type === 'blank') { i++; continue; }
    let end = i + 1;
    if (type === 'fence') {
      const marker = FENCE.exec(all[i])[1];
      while (end < all.length && !closesFence(all[end], marker)) end++;
      if (end < all.length) end++;
    } else if (type !== 'heading') {
      while (end < all.length && classify(all[end]) === type) end++;
    }
    const slice = all.slice(i, end);
    const block = { type, line: i + 1, lines: slice.length, text: slice.join('\n') };
    if (type === 'heading') {
      const m = HEADING.exec(slice[0]);
      Object.assign(block, { level: m[1].length, title: m[2].trim() });
    }
    if (type === 'table') block.rows = slice;
    blocks.push(block);
    i = end;
  }
  return blocks;
}

// Blocks after a heading block up to the next heading of the same or a higher rank.
export function sectionOf(blocks, index) {
  const head = blocks[index];
  if (!head || head.type !== 'heading') return [];
  let end = index + 1;
  while (end < blocks.length && !(blocks[end].type === 'heading' && blocks[end].level <= head.level)) end++;
  return blocks.slice(index + 1, end);
}

// Local inline links outside fenced blocks as { line, label, target }.
export function extractLinks(text) {
  const skip = fenceLines(text);
  const links = [];
  text.split('\n').forEach((content, i) => {
    if (skip.has(i + 1)) return;
    for (const m of content.matchAll(LINK)) {
      if (m[2] === '' || /^(https?:|mailto:|#)/.test(m[2])) continue;
      links.push({ line: i + 1, label: m[1], target: m[2].split('#')[0] });
    }
  });
  return links;
}

// Rewrites relative link targets as if the text sat in the root-relative directory dir.
export function rebaseLinks(text, dir) {
  const skip = fenceLines(text);
  const lines = text.split('\n').map((content, i) => {
    if (skip.has(i + 1)) return content;
    return content.replace(LINK, (whole, label, target, title) => {
      if (target === '' || /^(http|mailto:|#|\/)/.test(target)) return whole;
      const [file, ...frag] = target.split('#');
      const next = path.posix.normalize(path.posix.join(dir, file));
      return `[${label}](${next}${frag.length ? `#${frag.join('#')}` : ''}${title ? ` ${title}` : ''})`;
    });
  });
  return lines.join('\n');
}

// Shared command line of a generator: writes its files, or verifies them with --check.
export async function runGenerator(name, generate, argv) {
  const args = parseArgs(argv, ['--check']);
  if (!args) {
    console.error(`usage: node tools/docs/${name}.mjs [--root <dir>] [--check]`);
    return 2;
  }
  const { files, errors, notes } = await generate(args.root);
  for (const error of errors || []) console.error(`${name}: ${error}`);
  for (const note of notes || []) console.log(`${name}: ${note}`);
  if (errors && errors.length > 0) return 1;
  const stale = Object.keys(files).filter((rel) => readText(path.join(args.root, rel)) !== files[rel]);
  if (args.flags.has('--check')) {
    for (const rel of stale) console.error(`${name}: ${rel} is out of date or was edited by hand; run: node tools/docs/${name}.mjs`);
    return stale.length > 0 ? 1 : 0;
  }
  for (const rel of stale) {
    const file = path.join(args.root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, files[rel]);
    console.log(`${name}: wrote ${rel}`);
  }
  return 0;
}
