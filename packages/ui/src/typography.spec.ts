import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as typographyStories from './stories/Typography.stories.tsx';
import { expectBecause } from './test-support.ts';
import { fontFaces, tokens } from './tokens/tokens.ts';

const packageRoot = join(__dirname, '..');
const script = join(packageRoot, 'scripts', 'font-coverage.mjs');

// The 33 letters of the Ukrainian alphabet, lower and upper case, and the apostrophe in both
// of its common forms.
const alphabet = 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя';
const codePoints = [...alphabet, ...alphabet.toUpperCase(), "'", 'ʼ'].map(
  (letter) => letter.codePointAt(0) as number,
);

const weights = [...new Set(Object.values(tokens.fontWeight))];

interface Coverage {
  family: string;
  weight: number;
  numGlyphs: number;
  missing: number[];
}

// The font is read by the parser in scripts/font-coverage.mjs; nothing is rendered.
function coverage(file: string): Coverage {
  const result = spawnSync(
    process.execPath,
    [script, join(packageRoot, file), codePoints.join(',')],
    { encoding: 'utf8' },
  );
  expectBecause(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as Coverage;
}

describe('typeface', () => {
  it('ships the licence file of the free typeface in the package', () => {
    const licence = readFileSync(join(packageRoot, 'fonts', 'LICENSE'), 'utf8');
    expect(licence).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/);
  });

  it('each weight covers the Ukrainian alphabet and the typography story file declares the Ukrainian sample', () => {
    expect(weights.length).toBeGreaterThanOrEqual(3);
    for (const weight of weights) {
      const files = fontFaces.filter((face) => face.weight === weight);
      expectBecause(files.length, `no font file for weight ${weight}`).toBeGreaterThan(0);
      const results = files.map((face) => {
        expectBecause(existsSync(join(packageRoot, face.file)), `${face.file} is missing`).toBe(
          true,
        );
        return coverage(face.file);
      });
      // a code point is covered when at least one file of that weight has its glyph
      const missing = codePoints.filter((cp) =>
        results.every((result) => result.missing.includes(cp)),
      );
      expectBecause(
        missing.map((cp) => String.fromCodePoint(cp)),
        `weight ${weight} lacks glyphs`,
      ).toEqual([]);
    }

    // the story file declares a Ukrainian story and its source holds the whole alphabet
    expect(Object.keys(typographyStories)).toContain('Ukrainian');
    const source = readFileSync(
      join(packageRoot, 'src', 'stories', 'Typography.stories.tsx'),
      'utf8',
    );
    const absent = [...alphabet].filter((letter) => !source.includes(letter));
    expect(absent).toEqual([]);
  });

  it('the font files are the ones the font faces name: a font of that family and weight', () => {
    for (const face of fontFaces) {
      const result = coverage(face.file);
      // the static instances keep the name table of the variable font they were cut from
      // ("Montserrat Thin Medium"), so the family is matched by its first word, the weight by its class
      expect(result.family.split(' ')[0]).toBe(face.family);
      expect(result.weight).toBe(face.weight);
      expect(result.numGlyphs).toBeGreaterThan(50);
    }
  });

  it('the stylesheet serves every font file from the package and no font from anywhere else', () => {
    const css = readFileSync(join(packageRoot, 'src', 'styles.css'), 'utf8');
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((match) =>
      (match[1] as string).replace(/['"]/g, ''),
    );
    expect(urls.sort()).toEqual(fontFaces.map((face) => `../${face.file}`).sort());
    expect(css).not.toMatch(/https?:\/\//);
  });
});
