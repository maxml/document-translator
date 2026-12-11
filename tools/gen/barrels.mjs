import { join, posix } from 'node:path';
import { CONVENTIONS } from './conventions.mjs';
import { isMain, listFiles, readIfExists, runCli } from './lib.mjs';

const CONFIG_DIR = 'tools/gen';
const CONFIG_RE = /^barrels\.config\.[a-z0-9-]+\.json$/;
const ORDER_RE = /^export\s+const\s+order\s*=\s*(-?\d+)\b/m;
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function parseConfig(path, text, errors) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    errors.push(`${path}: invalid JSON (${error.message})`);
    return [];
  }
  if (!data || !Array.isArray(data.conventions)) {
    errors.push(`${path}: missing "conventions" array`);
    return [];
  }
  const valid = data.conventions.filter((e) => e && typeof e.id === 'string');
  if (valid.length < data.conventions.length)
    errors.push(`${path}: every convention needs a string id`);
  return valid;
}

async function loadConfigs(root, errors) {
  const entries = [];
  for (const path of await listFiles(root, CONFIG_DIR)) {
    if (posix.dirname(path) !== CONFIG_DIR || !CONFIG_RE.test(posix.basename(path))) continue;
    const text = await readIfExists(join(root, path));
    if (text !== null) entries.push(...parseConfig(path, text, errors));
  }
  return entries;
}

function mergeConventions(entries) {
  const map = new Map(CONVENTIONS.map((c) => [c.id, { ...c }]));
  for (const entry of entries) map.set(entry.id, { ...map.get(entry.id), ...entry });
  return [...map.values()];
}

function checkConventions(list, errors) {
  const byOutput = new Map();
  const valid = [];
  for (const c of list) {
    if (![c.pattern, c.output, c.name].every((v) => typeof v === 'string')) {
      errors.push(`convention "${c.id}": needs pattern, output and name`);
    } else if (byOutput.has(c.output)) {
      errors.push(
        `convention "${byOutput.get(c.output)}" and "${c.id}" have the same output ${c.output}`,
      );
    } else {
      byOutput.set(c.output, c.id);
      valid.push(c);
    }
  }
  return valid;
}

function compile(pattern, loose = false) {
  const names = [];
  const source = pattern.split(/(\{[^{}]+\})/).map((part) => {
    if (!/^\{[^{}]+\}$/.test(part)) return part.replace(/[\\^$.*+?()[\]{}|\-]/g, '\\$&');
    const name = part.slice(1, -1);
    if (names.includes(name)) return loose ? '[A-Za-z0-9_-]+' : `\\k<${name}>`;
    names.push(name);
    return `(?<${name}>[A-Za-z0-9_-]+)`;
  });
  return { names, re: new RegExp(`^${source.join('')}$`) };
}

function matchFiles(conv, files) {
  const { names, re } = compile(conv.pattern);
  const out = [];
  for (const path of files) {
    const m = path.split('/').includes('generated') ? null : re.exec(path);
    if (!m) continue;
    const values = names.map((n) => m.groups[n]);
    if (names.length > 0 && (conv.exclude ?? []).includes(values[0])) continue;
    out.push({ path, id: names.length > 0 ? values.join('/') : path });
  }
  return out;
}

function compileDeep(pattern) {
  const source = (text) =>
    text
      .split(/(\{[^}]+\})/)
      .map((part) =>
        /^\{[^}]+\}$/.test(part) ? '[A-Za-z0-9_-]+' : part.replace(/[\\^$.*+?()[\]{}|\-]/g, '\\$&'),
      )
      .join('');
  const slash = pattern.lastIndexOf('/');
  const dir = pattern.slice(0, slash);
  const file = pattern.slice(slash + 1);
  return new RegExp('^' + source(dir) + '(?:/[A-Za-z0-9_-]+)+/' + source(file) + '$');
}

function folderMisses(conv, files) {
  if (!conv.pattern.endsWith('/index.ts')) return [];
  const dirPattern = conv.pattern.slice(0, -'/index.ts'.length);
  const { names, re } = compile(dirPattern);
  const present = new Set(files);
  const out = [];
  for (const path of files) {
    if (path.split('/').includes('generated')) continue;
    const folder = posix.dirname(path);
    const match = re.exec(folder);
    if (!match) continue;
    if (names.length > 0 && (conv.exclude ?? []).includes(match.groups[names[0]])) continue;
    const base = posix.basename(path);
    if (!/\.(?:ts|tsx)$/.test(base)) continue;
    if (base === 'index.ts') continue;
    if (/\.(?:spec|test)\.(?:ts|tsx)$/.test(base) || /\.d\.ts$/.test(base)) continue;
    if (present.has(folder + '/index.ts')) continue;
    out.push(
      `${path}: its folder has no index.ts, so the convention "${conv.id}" does not register it`,
    );
  }
  return out;
}

function nearMisses(conv, files) {
  const { names, re } = compile(conv.pattern);
  const loose = compile(conv.pattern, true).re;
  const deep = compileDeep(conv.pattern);
  const out = [];
  const seen = new Set();
  const message = (path) =>
    `${path}: follows no convention; it looks like "${conv.id}" but does not match ${conv.pattern}`;
  for (const path of files) {
    if (path.split('/').includes('generated')) continue;
    const match = loose.exec(path);
    if (!match || re.test(path)) continue;
    if (names.length > 0 && (conv.exclude ?? []).includes(match.groups[names[0]])) continue;
    out.push(message(path));
    seen.add(path);
  }
  if (conv.pattern.slice(conv.pattern.lastIndexOf('/') + 1) !== 'index.ts') {
    for (const path of files) {
      if (
        seen.has(path) ||
        path.split('/').includes('generated') ||
        !deep.test(path) ||
        re.test(path)
      )
        continue;
      const first = conv.pattern.indexOf('{');
      const prefix = conv.pattern.slice(0, first);
      if (
        first !== -1 &&
        path.startsWith(prefix) &&
        (conv.exclude ?? []).includes(path.slice(prefix.length).split('/')[0])
      )
        continue;
      out.push(message(path));
      seen.add(path);
    }
  }
  return out.concat(folderMisses(conv, files));
}

async function readOrders(matches, root, errors) {
  for (const m of matches) {
    const hit = ORDER_RE.exec((await readIfExists(join(root, m.path))) ?? '');
    if (hit) m.order = Number(hit[1]);
    else errors.push(`${m.path}: declares no order (add: export const order = <integer>)`);
  }
  const groups = new Map();
  for (const m of matches.filter((x) => x.order !== undefined)) {
    groups.set(m.order, [...(groups.get(m.order) ?? []), m.path]);
  }
  for (const [n, paths] of groups) {
    if (paths.length > 1) errors.push(`${paths.join(' and ')} declare the same order ${n}`);
  }
}

async function sortMatches(conv, matches, root, errors) {
  matches.sort(byPath);
  if (!conv.ordered) return matches;
  await readOrders(matches, root, errors);
  return matches.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || byPath(a, b));
}

function importPath(dir, path) {
  const rel = posix.relative(dir, path).replace(/\.tsx?$/, '');
  return rel.startsWith('../') ? rel : `./${rel}`;
}

function render(conv, matches) {
  const head = `// Generated by tools/gen/barrels.mjs from the convention "${conv.id}". Do not edit by hand.`;
  if (matches.length === 0) return `${head}\n\nexport const ${conv.name} = [] as const;\n`;
  const dir = posix.dirname(conv.output);
  const imports = matches.map((m, i) => `import * as entry${i} from '${importPath(dir, m.path)}';`);
  const rows = matches.map((m, i) => {
    const order = conv.ordered ? `    order: ${m.order},\n` : '';
    return `  {\n    id: '${m.id}',\n    path: '${m.path}',\n${order}    module: entry${i},\n  },`;
  });
  return [head, ...imports, '', `export const ${conv.name} = [`, ...rows, '] as const;', ''].join(
    '\n',
  );
}

export async function generate(root) {
  const errors = [];
  const convs = checkConventions(mergeConventions(await loadConfigs(root, errors)), errors);
  const segments = [...new Set(convs.map((c) => c.pattern.split('/')[0]))];
  const sources = [];
  for (const segment of segments) sources.push(...(await listFiles(root, segment)));
  const files = {};
  for (const conv of convs) {
    errors.push(...nearMisses(conv, sources));
    const matches = await sortMatches(conv, matchFiles(conv, sources), root, errors);
    const exists = (await readIfExists(join(root, conv.output))) !== null;
    if (matches.length > 0 || exists) files[conv.output] = render(conv, matches);
  }
  return { files: errors.length > 0 ? {} : files, errors };
}

if (isMain(import.meta.url)) process.exitCode = await runCli('barrels', generate);
