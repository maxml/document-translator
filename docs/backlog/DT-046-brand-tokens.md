---
id: DT-046
title: Define the Stark design tokens and a typeface that covers Cyrillic
status: proposed
priority: P1
size: M
risk: high
epic: EP-00
depends_on: [DT-001]
owns: [packages/ui/**, docs/design/brand.md, docs/research/branding/**, docs/decisions/DT-046.md, docs/prompts/DT-046.md]
must_not_touch: [apps/api/**, apps/worker/**]
---
## Goal

The interface looks like it belongs to Stark, from one tokens file that every screen and the prototype use, without shipping anything the company has not licensed to us.

## Context

The brief says: "Branded for Stark (find the branding online)". The file name of the brief and the company site identify Stark Future.

What was observed on the pages captured on 2026-12-10 (an observation of those pages, no claim about a brand rule): a dark default, a neutral palette of black, near-black greys and white with transparent whites for secondary text and borders, colour used for states only (red, orange, green), pill-shaped buttons, cards with a 16 pixel radius. The dark default here is our design choice informed by those pages.

The company's typefaces are served from its own site with no open licence, and its terms reserve the name, marks and logo. So the tokens name a free typeface, and the logo is not copied.

The audience (DECISIONS.md, "Who this is for") publishes in several languages, and the interface shows Ukrainian and other Cyrillic text next to Latin text. A typeface without Cyrillic would fall back per glyph and break the look exactly where the product is used.

## Acceptance

A1. The system shall define colour, type, radius and spacing tokens in one file in `packages/ui` and export them as CSS variables in the one stylesheet of the package, which an application imports in its root layout; the styling configuration, if the workspace uses a utility framework, shall live in the package and read the same tokens, so that no application holds a preset or a stylesheet of its own, and at most the one-line configuration file its framework requires, which re-exports the package's (the rule DT-076 A2 checks). → test: packages/ui/src/tokens.spec.ts::every token is exported as a CSS variable of the package stylesheet and the package's styling configuration holds no value that is not a token

A2. If a text and background pair used by a component has a contrast ratio under 4.5 to 1 for body text or 3 to 1 for large text, then the system shall fail the contrast check and name the pair. → command: `pnpm nx run ui:check-contrast` exits 0

A3. The system shall ship a free typeface whose licence file is in the package and which has glyphs for every character of the Ukrainian alphabet in each weight the tokens use, and the typography story shall render a Ukrainian sample. → test: packages/ui/src/typography.spec.ts::each weight covers the Ukrainian alphabet and the typography story file declares the Ukrainian sample; the story is built and served by DT-076 A1, which creates the Storybook target of the package

A4. If a file of `packages/ui` uses a raw colour value where a token exists, then the system shall fail lint and name the file; the application trees are judged by their own tickets (DT-041 A6, DT-077 A6). → command: `pnpm nx run ui:check-no-raw-colors` exits 0 on `packages/ui`

A5. The system shall contain no logo file and no typeface file of the company, and shall show the name as text. → command: `git ls-files | grep -i -e wordmark -e "stark.*\.svg" -e "stark.*\.woff"` prints nothing

A6. The system shall give every base component (button, input, select, file drop area, progress bar, alert with a code, table, dialog) a story in each state it has, and an export without a story shall fail the test. → test: packages/ui/src/stories.spec.ts::every exported component has a story

## Test plan

The research report on the brand, with its sources, is kept under `docs/research/branding/` and is listed by the research index (DT-002 A4). Before the report is committed, the entry gate of DT-002 is run on it (`node tools/adr/entry-gate.mjs docs/research/branding`, DT-002 A4), and its output is committed in `docs/decisions/DT-046.md`. The typography story and the glyph coverage test, the files of this ticket that hold Ukrainian text, are listed in `docs/sample-paths/DT-046.json`.

The glyph coverage test reads the font files with a font parser and checks the code points; it does not render. The contrast check computes ratios from the token values for the pairs each component declares.

`docs/design/brand.md` records what was observed, on which date, and which parts are our choice.

## Must not

Copy the company's logo, wordmark or font files into the repository. State an observed style as a rule of the company's brand. Imply affiliation: the README says this is an assessment project and is not affiliated with the company.

## Out of scope

Screens (DT-004 and DT-069 for the prototype, DT-041 and the later interface tickets for the screens of the interface package). Storybook as a service of its own, the move of its configuration out of the web application, and the checks that both applications take every element from this package and that every inventory state has a story (DT-076). This ticket writes story files and no Storybook configuration; DT-076 creates the package's Storybook target, builds these stories and serves them.

## Open questions

- Logo and name. Default: no logo file, the name as text, a free typeface with Cyrillic. A written licence from the company for its mark or typeface would change this.
- Which free typeface. Default: the closest geometric sans with full Cyrillic under an open licence, chosen by rendering the Ukrainian sample in each candidate; the choice and its reason go into `docs/design/brand.md`.
- Light theme. Default: dark only in the first version.
