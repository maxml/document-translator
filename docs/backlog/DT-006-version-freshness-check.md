---
id: DT-006
title: Check every pinned version against the registry on the day
status: proposed
priority: P1
size: M
risk: low
epic: EP-00
depends_on: [DT-001]
owns: [tools/versions/**, docs/decisions/DT-006.md, docs/prompts/DT-006.md]
must_not_touch: [package.json, pnpm-lock.yaml, compose/**]
---
## Goal

One command says, for every package and every container image the stack pins, whether it is the latest release on the day the command runs, so "we use current versions" is a result that anyone can reproduce.

## Context

This project requires that the latest versions of everything are used and that this is checked, because stale versions caused trouble before. The workspace this project began from arrives at the versions DT-001 A4 checks, and from then on this check keeps them current.

The brief asks for a stack "that works anywhere". Reviewers on arm64 machines get emulation, or no image at all, from an image published for amd64 only, so the same command checks the platforms of every pinned image.

Search summaries were wrong about versions more than once during the investigations, so the only accepted source is the registry itself: `npm view <package> version time.modified` for packages and the registry's manifest for image tags and digests.

A pin that is deliberately behind (a release candidate published under the latest tag, a major published days ago with a known defect) is allowed when it is written down with a reason and a date. "Nothing forced the upgrade" is no reason: the data access library was first left two majors behind on that ground, and the workspace now carries the latest stable 7.x.

Two pins are behind on the day this ticket is written. TypeScript stays on 6.0.x, because 7.0.2 has no programmatic compiler API and typescript-eslint, the Nx JavaScript plugin and the Next.js lint configuration declare peer ranges that end below it (`<6.1.0`, `^5.8 || ^6`). The Prisma command line package stays on the latest stable 7.x, because the registry's latest tag of that package is a release candidate of the next major. Each entry names the condition that ends it, and the check reads that condition from the registry, so an entry that is no longer needed fails.

## Acceptance

A1. When `node tools/versions/check.mjs` is run, the system shall print one row per direct dependency of every workspace package and per image in the compose files, with the pinned version, the latest version in the registry, the date the registry was read and the command that read it. → command: `node tools/versions/check.mjs --json` exits 0 or 1 and its output validates against `tools/versions/report.schema.json`

A2. If a pinned version is behind the latest release and has no entry in `tools/versions/behind.json` with a reason and a date, then the system shall exit 1 and name the package. → test: tools/versions/check.spec.mjs::a stale pin without a recorded reason fails

A3. If the registry cannot be reached, then the system shall exit 2 and say so, and shall not report the pins as current. → test: tools/versions/check.spec.mjs::an unreachable registry is reported as an error

A4. If an image pinned in the compose files has no manifest for linux/amd64 or for linux/arm64 under its digest and has no entry in `tools/versions/platforms.json` with a reason and a date, then the system shall exit 1 and name the image and the missing platform. → test: tools/versions/check.spec.mjs::an image without an arm64 manifest and without a recorded reason fails

A5. If an entry in `tools/versions/behind.json` names blocking packages with the peer range that excludes the newer version, and the registry now shows every one of those ranges accepting it, then the system shall exit 1 and name the entry as expired; the file shall hold the TypeScript entry with its three blocking packages and the Prisma command line entry with the pre-release tag as its reason. → test: tools/versions/check.spec.mjs::an entry whose blocking peer ranges now accept the newer version fails as expired

## Test plan

Mutation for A5: skip the peer range read for entries in the file; the expired-entry test goes red.

The tests run against a local fixture registry response, so they need no network. The real command needs network and is run by hand and before submission; it is not part of the push pipeline, where a new upstream release would turn an unrelated change red.

Mutation for A3: treat a failed registry call as "no newer version"; the unreachable registry test goes red.

Mutation for A4: read the platforms from the tag in place of the pinned digest; the platform test goes red on the fixture whose tag and digest differ.

## Out of scope

Upgrading anything. An upgrade is its own change with its own test run.

## Open questions

- Whether the check also runs on a schedule in CI. Default: by hand and in the final procedure run (DT-098), since a scheduled failure on a public repository helps nobody during the review window; a longer life for the repository would make a weekly run worth its noise.
