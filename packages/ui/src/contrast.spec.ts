import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPairs, contrastRatio } from './contrast.ts';
import { componentMetas } from './components/registry.ts';
import { expectBecause } from './test-support.ts';
import { tokens } from './tokens/tokens.ts';

const packageRoot = join(__dirname, '..');
const script = join(packageRoot, 'scripts', 'check-contrast.mjs');

function runCheck(args: string[] = []) {
  return spawnSync(process.execPath, [script, ...args], { cwd: packageRoot, encoding: 'utf8' });
}

describe('contrastRatio', () => {
  it('matches the WCAG 2 reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('is symmetric and accepts three, six and eight digit hex values', () => {
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(contrastRatio('#000000', '#ffffff'), 8);
    expect(contrastRatio('#e0e0e0ff', '#242424')).toBeCloseTo(
      contrastRatio('#e0e0e0', '#242424'),
      8,
    );
  });

  it('flattens a transparent colour over the colour behind it before it computes', () => {
    const flat = contrastRatio('#e0e0e0', '#474747');
    // #ffffff29 is white at 16% over #242424, which is #474747
    expect(contrastRatio('#e0e0e0', '#ffffff29', '#242424')).toBeCloseTo(flat, 1);
  });

  it('reproduces the research figure for red text on the page colour', () => {
    const ratio = contrastRatio(tokens.color.danger, tokens.color.page);
    expect(ratio).toBeGreaterThan(3.9);
    expect(ratio).toBeLessThan(4.1);
  });
});

describe('checkPairs', () => {
  it('names the pair that is under 4.5 for body text and passes the same pair as large text', () => {
    const body = checkPairs(
      [{ name: 'danger small', fg: 'danger', bg: 'page', kind: 'body' }],
      tokens.color,
    );
    expect(body[0]?.ok).toBe(false);
    expect(body[0]?.name).toBe('danger small');
    expect(body[0]?.required).toBe(4.5);
    const large = checkPairs(
      [{ name: 'danger large', fg: 'danger', bg: 'page', kind: 'large' }],
      tokens.color,
    );
    expect(large[0]?.ok).toBe(true);
    expect(large[0]?.required).toBe(3);
  });

  it('rejects a pair that names a colour which is not a token', () => {
    expect(() =>
      checkPairs([{ name: 'ghost', fg: 'nope', bg: 'page', kind: 'body' }] as never, tokens.color),
    ).toThrow(/nope/);
  });
});

describe('ui:check-contrast', () => {
  it('every component declares at least one pair and every declared pair of the package passes', () => {
    expect(componentMetas.length).toBeGreaterThanOrEqual(8);
    for (const meta of componentMetas) {
      expectBecause(meta.pairs.length, `${meta.name} declares no contrast pair`).toBeGreaterThan(0);
    }
    const failures = componentMetas.flatMap((meta) =>
      checkPairs(meta.pairs, tokens.color).filter((result) => !result.ok),
    );
    expect(failures).toEqual([]);
  });

  it('exits 0 on the package', () => {
    const result = runCheck();
    expectBecause(result.status, result.stdout + result.stderr).toBe(0);
  });

  it('exits 1 and names the component and the pair when a pair is under the minimum', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-contrast-'));
    const file = join(dir, 'metas.ts');
    writeFileSync(
      file,
      `export const componentMetas = [{ name: 'Bad', states: ['Default'], pairs: [{ name: 'danger small on page', fg: 'danger', bg: 'page', kind: 'body' }] }];\n`,
    );
    const result = runCheck(['--metas', file]);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain('Bad');
    expect(result.stdout + result.stderr).toContain('danger small on page');
  });
});
