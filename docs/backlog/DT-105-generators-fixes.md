---
id: DT-105
title: Make the generators read only code maps, never skip their acceptance test, and record what landed
status: proposed
priority: P2
size: M
risk: low
epic: EP-09
depends_on: [DT-007]
owns: [tools/gen/messages.mjs, tools/gen/workspace.spec.mjs, tools/gen/messages.spec.mjs, docs/decisions/DT-007.md, docs/prompts/DT-007.md, docs/decisions/DT-105.md, docs/prompts/DT-105.md]
must_not_touch: [tools/gen/env-example.mjs]
---
## Goal

The message generator does what its decision says, the workspace test either runs or fails, and the DT-007 fragments describe the change that landed.

## Context

Found in the review of pull request #7 (DT-007).

- `readCodes` in `tools/gen/messages.mjs` treats every exported plain object as a code map, while the DT-007 decision fragment says "an export of another shape is ignored". A catalogue file that also exports `httpStatus = { file_too_large: 413 }` makes `messages.mjs --check` exit 1, so one helper export in a domain file fails `all.mjs --check` for everyone.
- `tools/gen/workspace.spec.mjs` uses `hasPnpm ? test : test.skip`, so the A4 test ("adding a package changes no root file except the lock file") is skipped on any runner without pnpm, and the comment above it says the test daemon is such a runner. The suite passes and nothing shows that A4 was not checked.
- `docs/decisions/DT-007.md` says the `.env.example` check stays red until a ports slice exists, but `packages/config/src/slices/ports.ts` is on the base and the check passes. It also describes `apps/api/src/accounts/users.module.ts` and a generated barrel as committed with the change; the tree has `apps/api/src/users/users.module.ts` and no such barrel in that change.
- `docs/prompts/DT-007.md` lists corrections of generated work but starts with `section: none`, so none of it reaches PROMPTS.md.

## Acceptance

A1. An exported object whose values are not objects is ignored by `messages.mjs`, as the decision says, and `--check` passes with it present. → test: `tools/gen/messages.spec.mjs::non-catalogue exports are ignored`
A2. On a runner without pnpm the workspace test fails with "pnpm is required" instead of being skipped. → test: `tools/gen/workspace.spec.mjs::adding a package changes no root file except the lock file`
A3. The DT-007 decision fragment describes only what the change landed, and the DT-007 prompt fragment names the PROMPTS.md section its corrections belong to. → command: `node tools/gen/all.mjs --check` exits 0 and PROMPTS.md contains the DT-007 corrections

## Test plan

Mutation for A1: restore "every plain object" and the spec with a helper export fails. A2 is checked by running the spec with `PATH` stripped of pnpm.
