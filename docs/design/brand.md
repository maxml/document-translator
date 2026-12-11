# Brand and design tokens

This file records what was observed on the company's public site, on which date, and which parts of the interface are our own choice. Nothing here is a rule of the company's brand: the company publishes no brand guide, and its terms reserve its name, marks, logo and "look and feel". The research is in `docs/research/branding/branding-research.md`.

## Observed on 2026-12-10

- A dark default: page `#242424`, header `#000000`, a surface `#1e1e1e`.
- A neutral palette of black, greys and white, with transparent white for secondary text and borders.
- Colour used for states only: red, orange, green.
- Pill-shaped buttons (160px radius), cards with a 16px radius, a 1100px content width.

## Our choice

- The dark default, dark only in the first version. A light theme is an open question of DT-046, not built.
- The token names and the flattened values: transparent text colours are written as solid greys (`#e0e0e0`, `#b0b0b0`) so that contrast can be computed, and the two transparent values (`#ffffff29` for fills and borders) are only used behind solid text.
- A lighter red, `#ff6b6b`, for small error text, because the observed red `#ff1717` has a contrast ratio of 3.98 to 1 on the page colour and fails for text under 18 points.
- The type scale, the weights 400, 500 and 600, the letter spacings and the spacing scale (a 4px unit).
- The name shown as text, `Stark Future`, with no logo file, and the footer line "Not affiliated with Stark Future".

## The typeface

The company's typefaces are served from its own site with no open licence, so none is shipped. The tokens name Montserrat, which is under the SIL Open Font License 1.1, with a system sans-serif stack as the fallback. The files and the licence are in `packages/ui/fonts/`, which hold the Latin and Cyrillic subsets of the weights 400, 500 and 600, taken from the `@fontsource/montserrat` package, version 5.3.1.

Why Montserrat: the brief needs Ukrainian and other Cyrillic text next to Latin text, so a typeface without Cyrillic would fall back per glyph and break the look where the product is used. The Ukrainian sample (all 33 letters in both cases, with the letters that Russian does not have) was rendered in six candidates under an open licence: Montserrat, Manrope, Onest, Inter, Geologica and Golos Text. All six covered the sample. Figtree, a candidate suggested by the research, has no Cyrillic subset in its package and was dropped. Montserrat was chosen because it is the most geometric of the six, with wide, round capitals that suit the uppercase tracked labels the company's site uses, while its Cyrillic letters keep the same construction as the Latin ones. This is a visual judgement, not a measurement.

The glyph coverage is tested, not only looked at: `packages/ui/src/typography.spec.ts` reads the font files with a font parser and checks the code points of the Ukrainian alphabet for each weight the tokens use.

## Contrast

`pnpm nx run ui:check-contrast` computes the ratios from the token values for the pairs each component declares and fails, naming the component and the pair, under 4.5 to 1 for body text and 3 to 1 for large text and non-text parts. The pairs and ratios of the current components are printed by that command.

## Where things live

- The tokens: `packages/ui/src/tokens/tokens.ts`, the one source.
- The stylesheet: `packages/ui/src/styles.css`, generated from the tokens by `pnpm nx run ui:build-css`; a test fails when it is stale. It is also the configuration of the utility framework, so no application holds a stylesheet or a preset of its own.
- The components and their stories: `packages/ui/src/components/<Name>/`. Every exported component has a story for each state it declares.
- The files that may hold a raw colour value: the tokens file and the generated stylesheet. `pnpm nx run ui:check-no-raw-colors` fails on any other file of the package.
