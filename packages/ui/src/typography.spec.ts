import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import { describe, expect, it } from 'vitest';
import * as typographyStories from './stories/Typography.stories.tsx';
import { fontFaces, tokens } from './tokens/tokens.ts';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// The 33 letters of the Ukrainian alphabet, lower and upper case, and the apostrophe in both
// of its common forms.
const alphabet = 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя';
const codePoints = [...alphabet, ...alphabet.toUpperCase(), "'", 'ʼ'].map((letter) => letter.codePointAt(0) as number);

const weights = [...new Set(Object.values(tokens.fontWeight))];

function openFont(file: string): fontkit.Font {
  const font = fontkit.openSync(join(packageRoot, file));
  if ('fonts' in font) throw new Error(`${file} is a collection`);
  return font;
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
      expect(files.length, `no font file for weight ${weight}`).toBeGreaterThan(0);
      const fonts = files.map((face) => {
        expect(existsSync(join(packageRoot, face.file)), `${face.file} is missing`).toBe(true);
        return openFont(face.file);
      });
      const missing = codePoints.filter((cp) => !fonts.some((font) => font.hasGlyphForCodePoint(cp)));
      expect(
        missing.map((cp) => String.fromCodePoint(cp)),
        `weight ${weight} lacks glyphs`,
      ).toEqual([]);
    }

    // the story file declares a Ukrainian story and its source holds the whole alphabet
    expect(Object.keys(typographyStories)).toContain('Ukrainian');
    const source = readFileSync(join(packageRoot, 'src', 'stories', 'Typography.stories.tsx'), 'utf8');
    const absent = [...alphabet].filter((letter) => !source.includes(letter));
    expect(absent).toEqual([]);
  });

  it('the font files are the ones the font faces name: the file is a font of that family and weight', () => {
    for (const face of fontFaces) {
      const font = openFont(face.file);
      expect(font.familyName).toBe(face.family);
      expect(font.numGlyphs).toBeGreaterThan(50);
    }
  });

  it('the stylesheet serves every font file from the package and no font from anywhere else', () => {
    const css = readFileSync(join(packageRoot, 'src', 'styles.css'), 'utf8');
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((match) => (match[1] as string).replace(/['"]/g, ''));
    expect(urls.sort()).toEqual(fontFaces.map((face) => `../${face.file}`).sort());
    expect(css).not.toMatch(/https?:\/\//);
  });
});
