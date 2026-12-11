import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectBecause } from './test-support.ts';
import { renderStylesheet } from './tokens/stylesheet.ts';
import { tokens, tokenVariables } from './tokens/tokens.ts';

const packageRoot = join(__dirname, '..');
const stylesheetPath = join(packageRoot, 'src', 'styles.css');

// The custom properties a stylesheet declares, comments removed. A declaration is
// `--name: value;` anywhere (inside :root, @theme or any other block).
function declaredProperties(css: string): Map<string, string> {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = new Map<string, string>();
  for (const match of withoutComments.matchAll(/(--[a-zA-Z0-9_*-]+)\s*:\s*([^;}]+)[;}]/g)) {
    found.set(match[1] as string, (match[2] as string).trim());
  }
  return found;
}

describe('design tokens', () => {
  it('defines colour, type, radius and spacing tokens in one file', () => {
    expect(Object.keys(tokens.color).length).toBeGreaterThanOrEqual(12);
    expect(Object.keys(tokens.font)).toEqual(expect.arrayContaining(['display', 'body', 'mono']));
    expect(Object.values(tokens.fontWeight).length).toBeGreaterThanOrEqual(3);
    expect(tokens.radius.pill).toBe('160px');
    expect(tokens.radius.lg).toBe('16px');
    expect(Object.keys(tokens.space).length).toBeGreaterThanOrEqual(6);
  });

  it('keeps the dark default of the research: page, surface and text values', () => {
    expect(tokens.color.page).toBe('#242424');
    expect(tokens.color.surface).toBe('#1e1e1e');
    expect(tokens.color.fg).toBe('#e0e0e0');
    expect(tokens.color['fg-muted']).toBe('#b0b0b0');
  });

  it("every token is exported as a CSS variable of the package stylesheet and the package's styling configuration holds no value that is not a token", () => {
    const css = readFileSync(stylesheetPath, 'utf8');
    const declared = declaredProperties(css);
    const variables = tokenVariables();

    // every token is a CSS variable with its value
    for (const [name, value] of Object.entries(variables)) {
      expectBecause(declared.get(name), `${name} missing from src/styles.css`).toBe(value);
    }
    // the stylesheet declares nothing else: a reset of a framework namespace is the only exception
    for (const [name, value] of declared) {
      if (name in variables) continue;
      const isReset = name.endsWith('*') && value === 'initial';
      expectBecause(
        isReset,
        `${name}: ${value} is declared in src/styles.css and is not a token`,
      ).toBe(true);
    }
  });

  it('the stylesheet is the generated one, so a token edit without a rebuild fails', () => {
    expect(readFileSync(stylesheetPath, 'utf8')).toBe(renderStylesheet());
  });

  it('the stylesheet is the package styling configuration: it imports the framework and holds the theme', () => {
    const css = readFileSync(stylesheetPath, 'utf8');
    expect(css).toMatch(/@import ['"]tailwindcss['"]/);
    expect(css).toMatch(/@theme/);
    expect(css).toMatch(/@source/);
  });

  it('the package holds one stylesheet and no framework configuration file of its own', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.name === 'node_modules'
          ? []
          : entry.isDirectory()
            ? walk(join(dir, entry.name))
            : [join(dir, entry.name)],
      );
    const files = walk(packageRoot).map((file) => file.slice(packageRoot.length + 1));
    expect(files.filter((file) => file.endsWith('.css'))).toEqual(['src/styles.css']);
    expect(
      files.filter((file) => /^(tailwind|postcss)\.config\./.test(file.split('/').pop() as string)),
    ).toEqual([]);
    expect(existsSync(stylesheetPath)).toBe(true);
  });

  it('the variable list has one entry per token of the tokens object, counted from the object itself', () => {
    const count = (value: unknown): number =>
      value !== null && typeof value === 'object'
        ? Object.values(value).reduce<number>((sum, inner) => sum + count(inner), 0)
        : 1;
    expect(Object.keys(tokenVariables()).length).toBe(count(tokens));
  });

  it('every token has a distinct variable name', () => {
    const names = Object.keys(tokenVariables());
    expect(new Set(names).size).toBe(names.length);
  });
});
