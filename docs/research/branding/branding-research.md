# Branding of the company the brief names

The brief says the interface is "Branded for Stark (find the branding online)". This note records what the company's public site shows, what could not be found, and what that means for the interface of this project. The decisions taken from it are in `docs/design/brand.md` and `docs/decisions/DT-046.md`.

## Who "Stark" is

The brief's file name and the company site identify Stark Future, a motorcycle maker in Barcelona. The match rests on the file name of the brief and on the site; no other source was consulted for it.

## What was observed

All of it was read on 2026-12-10 from the home page, the terms page and the 24 style sheets the home page links to. Nothing was copied into this repository.

- The default theme is dark. The page container has background `#242424` and text `#ffffffe0`, the header has background `#000`, and the page declares `theme-color` `#000000`. A light variant exists for application pages (background `#e0e0e0`) and for forms.
- The palette has no brand hue: black, near-black greys and white. Text hierarchy uses transparent white: `#ffffffe0` for primary text, `#ffffffa3` for secondary text, `#ffffff29` for glass-style button fills and borders.
- Colour is used for states only: red `#ff1717`, orange `#f15a24` (an "out of stock" label), green `#41c87f` (a status dot and a focus outline), and one cyan `#4bf9ef` badge. Error text on a light surface is `#b91c1c` on `#fef2f2`.
- Buttons are pills: `border-radius: 160px`, padding `8px 16px`, 14px text, weight 600, letter spacing `0.35px`. Cards have a 16px radius. The most frequent radii are 8px (83 uses), 16px (82), 160px (52), 4px (39). The content width is 1100px and the header is 80px high.
- The typefaces are declared by `@font-face` rules: Stark Sans (weights 200 to 500), Universal Sans Display (300 to 600) and Fragment Mono (400). The files are served from the company's own asset host. The declared fallback stack is `system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif`.
- The logo is a wordmark file served by the site, 160 by 10 units, drawn in one grey, `#4A4A4A`. On the black header that grey would be unreadable, so the live site probably serves another variant there; which file the header uses was not confirmed.

## What the terms say

The terms page names the contracting entity as Stark Future SL. Two clauses decide what this project may ship:

- Clause 6.1 says the services, including their "look and feel", logos and content, are protected, and prohibits modifying, copying, reproducing or distributing them "for any public or commercial purposes, except with our prior written consent".
- Clause 6.2 says the company's name, trademarks, logo and all related names, logos, designs and slogans are trademarks of the company or its affiliates or licensors.

Clause 5 (c), on prohibited use, was cut off in the extract and was not read in full.

## What could not be found

- No brand guide and no press kit: the press page links only to outside articles, and the paths `/brand`, `/media-kit`, `/press`, `/legal`, `/about` and `/careers` returned 404.
- No statement of the licence of the company's typefaces. The site serves the files and publishes no open licence. Any statement that Universal Sans is commercial or that Fragment Mono is open is general knowledge, not something the site says.
- Whether Stark Sans or Universal Sans has Cyrillic letters. The site's own copy is English.
- Logo clear space, minimum size and tone rules.

## What follows for this project

- Ship no file of the company: no logo, no wordmark, no font file. Show the name as text.
- Name a free typeface in the tokens. The reason for the choice and the candidates tested are in `docs/design/brand.md`.
- Do not state an observed style as a rule of the company's brand. The tokens are our choice, informed by what was observed.
- The footer says the project is not affiliated with the company, and so does the README.
- Contrast: red `#ff1717` on `#242424` has a ratio of 3.98 to 1, which fails for small text. The tokens add a lighter red for small error text.

## Sources

- Home page of the company, 2026-12-10: https://starkfuture.com/
- Terms and conditions, clauses 5, 6.1 and 6.2, 2026-12-10: https://starkfuture.com/terms?tab=tos
- The 24 style sheets linked from the home page, served from the company's asset host under `/frontend-assets/deploy/production/_next/static/chunks/`, read on 2026-12-10 for the colours, radii, spacing and `@font-face` rules quoted above.
- Press page, 2026-12-10: https://starkfuture.com/press-and-media
- Paths that returned 404 on 2026-12-10: `/brand`, `/media-kit`, `/press`, `/legal`, `/about`, `/careers`.
