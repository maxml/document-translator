import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tokens } from './tokens/tokens.ts';

const stylesheetPath = join(__dirname, 'styles.css');

// Every leaf of the tokens object, as group.name -> value, read from the object itself rather than
// from the hand-written list of variables, so a token added without a variable is seen.
function leaves(value: unknown, prefix: string[] = []): [string, string][] {
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => leaves(inner, [...prefix, key]));
  }
  return [[prefix.join('.'), String(value)]];
}

describe('design tokens in the stylesheet', () => {
  it('every token of the tokens file, not only those of the variable list, is a CSS variable with its value', () => {
    const css = readFileSync(stylesheetPath, 'utf8');
    const declared = new Map<string, string[]>();
    for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)) {
      const value = (match[2] as string).trim();
      declared.set(value, [...(declared.get(value) ?? []), match[1] as string]);
    }
    const missing = leaves(tokens)
      .filter(([path, value]) => {
        const [tokenGroup, ...rest] = path.split('.');
        const tokenName = rest.join('-');
        // the variable's name ends with the token's name and holds its value
        return !(declared.get(value) ?? []).some(
          (variable) =>
            variable.endsWith(`-${tokenName}`) ||
            (tokenGroup === 'space' && tokenName === 'unit' && variable === '--spacing'),
        );
      })
      .map(([path]) => path);
    expect(missing).toEqual([]);
  });
});
