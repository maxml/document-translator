import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fontFaces } from './tokens/tokens.ts';

const packageRoot = join(__dirname, '..');
const script = join(packageRoot, 'scripts', 'font-coverage.mjs');

// Characters of Ukrainian and English interface text beyond the letters: apostrophes, quotes,
// dashes, the number sign, the ellipsis and the minus sign (written as code points: the
// repository keeps text outside the Latin script to the sample paths).
const marks = [0x27, 0x2bc, 0x2019, 0xab, 0xbb, 0x2014, 0x2013, 0x2116, 0x2026, 0x2212].map(
  (codePoint) => String.fromCodePoint(codePoint),
);

function inRange(codePoint: number, unicodeRange: string): boolean {
  return unicodeRange.split(',').some((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, '').split('-');
    const low = parseInt(from as string, 16);
    const high = to === undefined ? low : parseInt(to, 16);
    return codePoint >= low && codePoint <= high;
  });
}

function missingIn(file: string, codePoints: number[]): number[] {
  const result = spawnSync(
    process.execPath,
    [script, join(packageRoot, file), codePoints.join(',')],
    {
      encoding: 'utf8',
    },
  );
  return (JSON.parse(result.stdout) as { missing: number[] }).missing;
}

describe('font faces', () => {
  it('route each typographic mark, in each weight, to a font file of the package that has its glyph', () => {
    const problems: string[] = [];
    for (const weight of [...new Set(fontFaces.map((face) => face.weight))]) {
      const faces = fontFaces.filter((face) => face.weight === weight);
      for (const mark of marks) {
        const codePoint = mark.codePointAt(0) as number;
        // the browser takes the face whose unicode-range holds the character, or the system font
        const face = faces.find((candidate) => inRange(codePoint, candidate.unicodeRange));
        if (!face) problems.push(`${weight} ${mark}: no face, system font`);
        else if (missingIn(face.file, [codePoint]).length > 0)
          problems.push(`${weight} ${mark}: ${face.file} has no glyph`);
      }
    }
    expect(problems).toEqual([]);
  });
});
