import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { tokens } from './tokens/tokens.ts';

const packageRoot = join(__dirname, '..');
const stylesheetPath = join(packageRoot, 'src', 'styles.css');

// Compiles the package stylesheet with the framework, as an application does when its root layout
// imports it, and returns the compiler (for its sources) and the CSS built with no utility class used.
async function compileStylesheet() {
  const compiler = await compile(readFileSync(stylesheetPath, 'utf8'), {
    base: dirname(stylesheetPath),
    loadStylesheet: async (id: string, base: string) => {
      const path =
        id === 'tailwindcss' ? require.resolve('tailwindcss/index.css') : resolve(base, id);
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    },
    loadModule: async (id: string) => {
      throw new Error(`no module expected, got ${id}`);
    },
  });
  return { compiler, css: compiler.build([]) };
}

// The value of a declaration with every var() replaced by the custom property it names, or its fallback.
function resolveVars(value: string, variables: Map<string, string>, depth = 0): string {
  if (depth > 20) return value;
  const start = value.indexOf('var(');
  if (start === -1) return value.trim();
  let level = 0;
  let end = start + 4;
  for (; end < value.length; end += 1) {
    if (value[end] === '(') level += 1;
    if (value[end] === ')') {
      if (level === 0) break;
      level -= 1;
    }
  }
  const inner = value.slice(start + 4, end);
  const comma = inner.indexOf(',');
  const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
  const fallback = comma === -1 ? '' : inner.slice(comma + 1);
  const replacement = variables.has(name) ? (variables.get(name) as string) : fallback;
  return resolveVars(
    value.slice(0, start) + replacement + value.slice(end + 1),
    variables,
    depth + 1,
  );
}

describe('a page that imports the package stylesheet', () => {
  it('sets its text in the body typeface of the tokens, without a class on every element', async () => {
    const { css } = await compileStylesheet();
    const variables = new Map<string, string>();
    for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)) {
      variables.set(match[1] as string, (match[2] as string).trim());
    }
    // the last font-family the cascade gives the root element or the body
    let pageFont: string | undefined;
    for (const rule of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
      const selectors = (rule[1] as string).split(',').map((selector) => selector.trim());
      if (!selectors.some((selector) => ['html', 'body', ':root', ':host'].includes(selector)))
        continue;
      const declaration = /(?:^|;)\s*font-family\s*:\s*([^;]+)/.exec(rule[2] as string);
      if (declaration) pageFont = declaration[1];
    }
    expect(pageFont).toBeDefined();
    // Without it a page shows the system sans in every component that does not carry font-body
    // (alert, labels, file drop area, progress bar, footer), in Ukrainian and in English.
    expect(resolveVars(pageFont as string, variables)).toBe(tokens.font.body);
  });

  it('generates the classes of every story file of the package', async () => {
    const { compiler } = await compileStylesheet();
    const roots = compiler.sources.map((source) => resolve(source.base, source.pattern));
    const storyFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name));
        else if (entry.name.endsWith('.stories.tsx')) storyFiles.push(join(dir, entry.name));
      }
    };
    walk(join(packageRoot, 'src'));
    // a story file outside every source of the stylesheet has its classes generated only if some
    // component happens to use them: the typography scale story shows text-h1 and text-h2 at 16px
    const unread = storyFiles
      .filter((file) => !roots.some((root) => !relative(root, file).startsWith('..')))
      .map((file) => relative(packageRoot, file));
    expect(unread).toEqual([]);
  });
});
