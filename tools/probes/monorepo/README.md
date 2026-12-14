# Probe: monorepo

Creates the same three-package workspace under three options and measures them. Feeds record 0012.

Rerun: `tools/probes/monorepo/run.sh` (needs Node, git and network access to the npm registry; installs under `work/` in this folder; refuses to start when the load average is above 20). The committed output of the last run is `output/run-output.txt`. `tools/probes/monorepo/run.sh --without-rule` is the mutation: the boundary rule is removed from the Nx option and the forbidden import row must turn to `no` (committed as `output/mutation-without-rule.txt`).

## The workspace

Three TypeScript packages: `core` and `util` (two leaves) and `app` (imports both). The rule is that `util` may use nothing, in particular not `core`. Each package builds with `tsc` and has one test run by `node --test`; a test needs the build of its package and of the packages it imports. A change to `core` therefore concerns `core` and `app` and not `util`.

## The options

- `nx`: npm workspaces plus Nx, with the boundary rule `@nx/enforce-module-boundaries` in ESLint and tags on the packages.
- `plain`: npm workspaces alone. There is no check of boundaries and no notion of "affected", so the row for the check is measured twice: with nothing added, and with an ESLint rule written by hand.
- `turbo`: npm workspaces plus Turborepo, with `turbo boundaries` and tags.

## What the run prints

Per option: that the check passes on the clean workspace (a check that fails there proves nothing, and the run stops); whether a forbidden import (a `util` file that imports `core` and declares it as a dependency) makes the option's check fail; the number of packages whose tests run after a commit that changes `core` (Nx: `affected` against the previous commit, Turborepo: the filter `...[HEAD~1]`, plain: every package); the time of the first build and of a second build with nothing changed, with the load average.

## Limits of what was measured

- Three tiny packages: cache and graph costs at the size of the real workspace (about 30 projects) were not measured.
- A remote cache, task distribution, generators and code ownership were not measured.
- The Nx option runs without its daemon, and no option ran in CI.
- Timings come from a shared machine under load and are quoted with the load average.
