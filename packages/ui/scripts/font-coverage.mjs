// Reads one font file with a font parser and prints, as JSON, its family, weight class and glyph
// count, and which of the given code points it has no glyph for.
// Usage: node scripts/font-coverage.mjs <font file> <code point>,<code point>,...
// It is a script of its own because the parser is an ES module and the specs run as CommonJS.
import * as fontkit from 'fontkit';

const [file, list = ''] = process.argv.slice(2);
if (!file) {
  console.error('usage: font-coverage.mjs <font file> <code point>,...');
  process.exit(2);
}
const font = fontkit.openSync(file);
const wanted = list.split(',').filter(Boolean).map(Number);
console.log(
  JSON.stringify({
    family: font.familyName,
    weight: font['OS/2'].usWeightClass,
    numGlyphs: font.numGlyphs,
    missing: wanted.filter((cp) => !font.hasGlyphForCodePoint(cp)),
  }),
);
