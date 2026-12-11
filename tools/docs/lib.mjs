import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Absolute directory of this file.
export const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));

// True when the running script is the file of the given import.meta.url.
export function isMain(metaUrl) {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
}

// Parses --root <dir> and the allowed flags; null on an unknown argument or a missing value.
export function parseArgs(argv, allowedFlags) {
  let root = process.cwd();
  const flags = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') {
      root = argv[++i];
      if (!root || root.startsWith('--')) return null;
    } else if (allowedFlags.includes(arg)) flags.add(arg);
    else return null;
  }
  return { root: path.resolve(root), flags };
}

// Reads a file as a string, or null when it cannot be read.
export function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// True when the path exists.
export function exists(file) { return fs.existsSync(file); }

// Parses a JSON file; null when missing, throws an Error naming the file when invalid.
export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try { return JSON.parse(text); } catch (error) { throw new Error(`invalid JSON in ${file}: ${error.message}`); }
}

// Reads a JSON config that ships next to this file; throws when missing.
export function toolConfig(name) {
  const data = readJson(path.join(TOOLS_DIR, name));
  if (data === null) throw new Error(`missing tool config: ${name}`);
  return data;
}

// Sorted root-relative files under root/dir, skipping node_modules and .git.
export function listFiles(root, dir) {
  const out = [];
  const walk = (rel) => {
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch {}
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const child = rel ? path.posix.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) out.push(child);
    }
  };
  const start = path.posix.normalize(dir || '.').replace(/\/+$/, '');
  walk(start === '.' ? '' : start);
  return out.sort();
}

// True when docs/decisions/<ticket>.md exists under root.
export function decisionExists(root, ticket) {
  if (typeof ticket !== 'string' || !ticket || path.basename(ticket) !== ticket) return false;
  return exists(path.join(root, 'docs', 'decisions', `${ticket}.md`));
}

const LIST_RE = /^(- |\* |\d+\. )/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const INLINE_RE = /(\[([^\]]*)\]\(\s*<?)([^)\s>]*)(>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\))/g;
const DEF_RE = /^( {0,3}\[([^\]]+)\]:\s*<?)([^\s>]+)([^\n]*)$/;

function fenceMarker(line) {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  return m && !(m[1][0] === '`' && m[2].includes('`')) ? m[1] : null;
}

function startsBlock(line) {
  return Boolean(fenceMarker(line) || HEADING_RE.test(line) || line.startsWith('|') || LIST_RE.test(line));
}

// Splits Markdown into heading, fence, table, list and paragraph blocks.
export function parseBlocks(text) {
  const src = text.split(/\r?\n/);
  if (src[src.length - 1] === '') src.pop();
  const blocks = [];
  const add = (type, start, end, extra = {}) => {
    const lines = src.slice(start, end);
    blocks.push({ type, line: start + 1, lines: lines.length, text: lines.join('\n'), ...extra });
    return end;
  };
  let i = 0;
  while (i < src.length) {
    const line = src[i];
    if (line.trim() === '') { i++; continue; }
    const marker = fenceMarker(line);
    const heading = HEADING_RE.exec(line);
    let j = i + 1;
    if (marker) {
      const closes = (s) => s.trim().startsWith(marker) && /^(`+|~+)$/.test(s.trim());
      while (j < src.length && !closes(src[j])) j++;
      i = add('fence', i, Math.min(j + 1, src.length));
    } else if (heading) {
      const title = (heading[2] || '').replace(/[ \t]+#+[ \t]*$/, '').trim();
      i = add('heading', i, j, { level: heading[1].length, title });
    } else if (line.startsWith('|')) {
      while (j < src.length && src[j].startsWith('|')) j++;
      i = add('table', i, j, { rows: src.slice(i, j) });
    } else if (LIST_RE.test(line)) {
      while (j < src.length && LIST_RE.test(src[j])) j++;
      i = add('list', i, j);
    } else {
      while (j < src.length && src[j].trim() !== '' && !startsBlock(src[j])) j++;
      i = add('paragraph', i, j);
    }
  }
  return blocks;
}

// The blocks after the heading at index, up to the next heading of the same or a higher level.
export function sectionOf(blocks, index) {
  const head = blocks[index];
  if (!head || head.type !== 'heading') return [];
  let end = index + 1;
  while (end < blocks.length && !(blocks[end].type === 'heading' && blocks[end].level <= head.level)) end++;
  return blocks.slice(index + 1, end);
}

function plainLines(text, sep) {
  const fenced = new Set();
  for (const b of parseBlocks(text)) {
    if (b.type === 'fence') for (let n = 0; n < b.lines; n++) fenced.add(b.line + n);
  }
  return text.split(sep).map((src, i) => ({ src, line: i + 1, plain: !fenced.has(i + 1) }));
}

// Every inline link and link reference definition outside fences, as { line, label, target }.
export function extractLinks(text) {
  const links = [];
  for (const { src, line, plain } of plainLines(text, /\r?\n/)) {
    if (!plain) continue;
    const def = DEF_RE.exec(src);
    const found = def ? [[def[2], def[3]]] : [...src.matchAll(INLINE_RE)].map((m) => [m[2], m[3]]);
    for (const [label, raw] of found) {
      if (!/^(https?:|mailto:|#)/i.test(raw)) links.push({ line, label, target: raw.split('#')[0] });
    }
  }
  return links;
}

function rebaseTarget(target, dir) {
  if (target === '' || /^(http|mailto:|#|\/)/.test(target)) return target;
  const [, file, frag] = /^([^#]*)(.*)$/.exec(target);
  return path.posix.normalize(path.posix.join(dir, file)) + frag;
}

// Rewrites relative link targets (inline and reference definitions) for a text placed in dir.
export function rebaseLinks(text, dir) {
  return plainLines(text, '\n').map(({ src, plain }) => {
    if (!plain) return src;
    const def = DEF_RE.exec(src);
    if (def) return `${def[1]}${rebaseTarget(def[3], dir)}${def[4]}`;
    return src.replace(INLINE_RE, (_m, pre, _label, target, post) => `${pre}${rebaseTarget(target, dir)}${post}`);
  }).join('\n');
}

// Number of lines a text takes when wrapped at the given width.
export function effectiveLines(text, width) {
  return text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.trim().length / width)), 0);
}

// Shared command line of a generator; returns the exit code and never exits the process.
export async function runGenerator(name, generate, argv) {
  const args = parseArgs(argv, ['--check']);
  if (!args) {
    console.error(`usage: node tools/docs/${name}.mjs [--root <dir>] [--check]`);
    return 2;
  }
  const { files = {}, errors = [], notes = [] } = await generate(args.root);
  for (const error of errors) console.error(`${name}: ${error}`);
  for (const note of notes) console.log(`${name}: ${note}`);
  if (errors.length > 0) return 1;
  const stale = Object.entries(files).filter(([rel, content]) => readText(path.join(args.root, rel)) !== content);
  if (args.flags.has('--check')) {
    for (const [rel] of stale) console.error(`${name}: ${rel} is out of date or was edited by hand; run: node tools/docs/${name}.mjs`);
    return stale.length > 0 ? 1 : 0;
  }
  for (const [rel, content] of stale) {
    fs.mkdirSync(path.dirname(path.join(args.root, rel)), { recursive: true });
    fs.writeFileSync(path.join(args.root, rel), content);
    console.log(`${name}: wrote ${rel}`);
  }
  return 0;
}
