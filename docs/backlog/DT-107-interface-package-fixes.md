---
id: DT-107
title: Make the interface package's brand and colour checks cover the whole repository, keep caller hints on fields, and enforce the spacing scale
status: proposed
priority: P2
size: M
risk: low
epic: EP-09
depends_on: [DT-046, DT-076]
owns: [packages/ui/src/brand-files.spec.ts, packages/ui/src/named-colors.ts, packages/ui/src/raw-colors-coverage.spec.ts, packages/ui/src/components/Input/**, packages/ui/src/components/Select/**, packages/ui/src/tokens/**, docs/decisions/DT-107.md, docs/prompts/DT-107.md]
must_not_touch: [apps/**]
---
## Goal

The DT-046 checks catch what they are named for anywhere in the repository, form fields keep the description a caller gives them, and only the spacing steps of the scale can be used.

## Context

Found in the review of pull request #3 (DT-046).

- `brand-files.spec.ts` runs `git ls-files` with `cwd` set to the package, so it lists files under `packages/ui` only. A `stark-wordmark.svg` added to `apps/web/public/` or `docs/` passes, and that is where a logo would most likely land.
- `named-colors.ts` catches a named colour only as a whole string literal or right after a longhand property, so `border: 1px solid red`, `outline: 2px solid white`, `style={{ border: "1px solid red" }}` and `bg-[red]` pass. `check-no-raw-colors.mjs` on a fixture with exactly those lines exits 0, while DT-046 A4 expects a raw colour that has a token to fail.
- `Input.tsx` and `Select.tsx` set `aria-invalid` and `aria-describedby` after `{...rest}`, so even when undefined they override the caller: a hint id passed through `aria-describedby` is always dropped, and with an error it is replaced instead of combined.
- `tokens.ts` emits `--space-1` to `--space-12`, but Tailwind spacing utilities read `--spacing` and `--spacing-*` only, so nothing uses these variables and any multiple of 4 px is allowed. `px-10` (40 px) is in the footer and the page shell, off the scale, and the tokens test passes.

## Acceptance

A1. The company-asset check lists the whole repository and fails on an offending file outside `packages/ui`. → test: `packages/ui/src/brand-files.spec.ts::an asset outside the package fails`
A2. The raw-colour check fails on a named colour inside a shorthand declaration, an inline style value and a Tailwind arbitrary value. → test: `packages/ui/src/raw-colors-coverage.spec.ts::named colours in shorthands and arbitrary values`
A3. A caller's `aria-describedby` on `Input` and `Select` is kept, and combined with the error id when there is an error. → test: `packages/ui/src/components/Input/Input.spec.tsx::caller hint is kept`
A4. A spacing class off the scale fails the tokens test, or the scale is reduced to the 4 px unit and the record says so. → test: `packages/ui/src/tokens/tokens.spec.ts::spacing is the scale only`

## Test plan

Each item adds the failing fixture first. Mutation per item: restore the package `cwd` (A1), restore the longhand-only pattern (A2), move the attributes back after `{...rest}` (A3), drop the reset of the default spacing (A4).
