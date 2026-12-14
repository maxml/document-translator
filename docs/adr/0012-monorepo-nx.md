---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: low
---

# 0012 Monorepo tool: Nx, against plain workspaces and against Turborepo

## Context and problem statement

The repository holds applications and packages that depend on each other: 29 directories under `apps` and `packages`, of which 16 carry a `project.json`. The monorepo tool has three jobs here: run a task across the workspace in dependency order and skip what has not changed, refuse an import that crosses a boundary the architecture forbids, and say which packages a change touches.

What the code does today, read at the commit of this record and not run here:

- Nx 24.1.1 (registry read 2026-12-14) runs the tasks. `pnpm build`, `pnpm test`, `pnpm lint` and `pnpm typecheck` are `nx run-many`, and the targets in `nx.json` are cached.
- The boundary rule is `@nx/enforce-module-boundaries` in `eslint.config.mjs`, with 9 constraints over the tags `type:` and `scope:` that the `project.json` files declare.
- `tools/workspace/cycles.mjs` reads the Nx project graph to refuse a cycle between projects.
- No script of the repository calls `nx affected`; `nx.json` only sets its base. So the affected computation measured in Q2 is a capability the repository does not use today.
- Package management is pnpm workspaces. The probe below used npm workspaces, because the probe installs its own dependencies with the tool that ships with Node.

The workspace this project began from ships Nx. This is a fact and not a reason for the choice.

Versions: Nx 24.1.1 (registry read 2026-12-14), `@nx/eslint-plugin` 24.1.1 (registry read 2026-12-14), Turborepo 2.11.14 (registry read 2026-12-14), TypeScript 6.0.3 (registry read 2026-12-14), ESLint 10.17.0 (registry read 2026-12-14), typescript-eslint 8.75.0 (registry read 2026-12-14).

## Decision drivers

- A forbidden import between packages fails a check.
- After a change to one package, only the packages it touches are tested.
- A second build with nothing changed is quick.
- The existing configuration (16 project files, the boundary constraints, the graph check, the plugins that infer targets) counts as the cost of switching.
- Few tools to install and learn.

## Considered options

- Nx 24.1.1 with ESLint boundary rules and tags (registry read 2026-12-14)
- Plain package-manager workspaces, with no task runner
- Turborepo 2.11.14 with `turbo boundaries` and tags (registry read 2026-12-14)

## Decision outcome

Chosen option: Nx, because the workspace is already configured for it and the run shows that Nx does what the product needs from a monorepo tool: it fails a forbidden import, runs only what a change touches, and caches a second build. The run does not show Nx ahead of Turborepo: Turborepo gave the same answer on the two yes or no rows and a faster second build (Q3). The choice therefore rests on the cost of switching, which is a reading of the code and not a measurement.

- What the run shows for Nx: the boundary rule fails a forbidden import and the same check passes on the clean workspace (Q1); a change to the leaf `core` runs the tests of `core` and `app` and not of `util` (Q2); a second build with nothing changed takes 5.7 seconds against a first build of 20.3 seconds (Q3); with the rule removed the forbidden import passes (Q4).
- What the run shows against it: plain workspaces answer no to Q1 and test every package in Q2; Turborepo answers like Nx on both and builds a second time in 1.6 seconds (Q3).
- The cost of switching: 16 `project.json` files, the 9 boundary constraints and the tags, the plugins in `nx.json` that infer the build, test and lint targets of Next.js, Vite, Jest and Vitest projects, the graph check, and the commands in the README. This is the reason to stay.
- What would make us revisit: a second build time that the real workspace feels (the probe has 3 tiny packages), or a boundary rule that Nx cannot express and Turborepo can.

### Consequences

- Good, the boundary rule runs in the lint that already exists (Q1).
- Good, `affected` is available when a pipeline outside this repository wants it (Q2), although nothing here calls it.
- Bad, a second build with nothing changed took 5.7 seconds, 3.6 times Turborepo's 1.6 seconds in the same run (Q3).
- Bad, the boundary check resolves a package import through its built output. During the development of the probe the check ran before the first build and passed over the forbidden import; the committed run therefore builds first. This was observed once and is not in the committed output, so the risk that a fresh clone's lint passes over a forbidden import until the packages have been built is to be confirmed and is not a measured row.
- Bad, the Nx plugins and their versions move together (all `@nx/*` packages are pinned to one version in `package.json`), which is more configuration than the other options need.

### Measured rows for the choice

- Q1 Nx: `forbidden import of core from util` fails the check with `exit 1`, and the check passes on the clean workspace with `exit 0`.
- Q2 Nx: `packages tested: 2`, `core` and `app`.
- Q3 Nx: `second build with nothing changed 5.7 seconds` against `first build 20.3 seconds`.
- Q4 Nx with the rule removed: the forbidden import `passes with exit 0`, so the row in Q1 rests on the rule.

### Measured rows against the choice

- Q1 plain workspaces: the check `passes with exit 0` with the forbidden import in place; only a rule written by hand in ESLint fails it.
- Q2 plain workspaces: `packages tested: 3`, every package, because there is no affected computation.
- Q3 Turborepo: `second build with nothing changed 1.6 seconds`, against 5.7 seconds for Nx.
- Q1 Turborepo and Q2 Turborepo: `fails with exit 1` and `packages tested: 2`, so Turborepo answers like Nx on the rows that are not timings.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-007; the cost of the graph and the cache at the size of the real workspace, which has 29 projects and not 3
- D2: exposed (no); ticket: DT-008; a remote cache and task distribution in a pipeline outside this repository
- D3: exposed (yes); ticket: DT-007; generators and the plugins that infer targets, which the probe's three packages do not use
- D4: exposed (yes); ticket: DT-001; pnpm workspaces against the npm workspaces the probe used
- D5: exposed (no); ticket: DT-008; behaviour in CI with no daemon and a cold cache

## Pros and cons of the options

### Nx

- Good, the boundary rule, the affected computation and the cache all work (Q1, Q2, Q3), and the repository's configuration exists (cost of switching).
- Bad, the slowest second build of the two task runners in the probe (Q3), and a boundary check that needs built packages.

### Plain package-manager workspaces

- Good, nothing to install beyond the package manager and TypeScript; the second build took 7.4 seconds and no cache is kept (Q3).
- Bad, no boundary check of its own (Q1) and no notion of affected packages (Q2).
- Rejected because: it fails two of the three drivers, the forbidden import and the affected tests, unless a rule and a script are written and kept by hand; the hand-written ESLint rule did fail the import in the run, so the first can be rebuilt, and the second cannot without a graph.

### Turborepo

- Good, the same answers as Nx on the boundary and the affected rows, and the fastest second build (Q1, Q2, Q3).
- Bad, its tag rules apply along the whole dependency chain: in the first design of the probe, a rule that "app may use only util" failed on the clean workspace because util itself used core, so the rule was restated as "util may use nothing". This was observed during the development of the probe and is not in the committed output.
- Rejected because: the run does not give a reason against it, and this is the row on which the choice is weakest. It was not chosen because switching means replacing 16 project files, the 9 constraints, the target-inferring plugins and the graph check, with no measured gain beyond a second build of a few seconds on three tiny packages.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Does a forbidden import between packages fail a check | Nx | passes on the clean workspace with exit 0; with the forbidden import fails with exit 1 | run-output.txt:nx: check on the clean workspace; run-output.txt:nx: forbidden import |
| Q1 Does a forbidden import between packages fail a check | Plain workspaces | with the forbidden import the check passes with exit 0; the hand-written ESLint rule fails it with exit 1 | run-output.txt:plain: forbidden import of core from util, check; run-output.txt:with a hand-written ESLint rule added |
| Q1 Does a forbidden import between packages fail a check | Turborepo | passes on the clean workspace with exit 0; with the forbidden import fails with exit 1 | run-output.txt:turbo: check on the clean workspace; run-output.txt:turbo: forbidden import |
| Q2 How many packages are tested after a change to one leaf package | Nx | 2 packages | run-output.txt:nx: after a change to core |
| Q2 How many packages are tested after a change to one leaf package | Plain workspaces | 3 packages | run-output.txt:plain: after a change to core |
| Q2 How many packages are tested after a change to one leaf package | Turborepo | 2 packages | run-output.txt:turbo: after a change to core |
| Q3 How long is a second build with nothing changed | Nx | 5.7 seconds after a first build of 20.3 seconds, load average 29.41 before and 28.43 after | run-output.txt:nx: first build |
| Q3 How long is a second build with nothing changed | Plain workspaces | 7.4 seconds after a first build of 9.6 seconds, load average 23.79 before and 23.96 after | run-output.txt:plain: first build |
| Q3 How long is a second build with nothing changed | Turborepo | 1.6 seconds after a first build of 9.2 seconds, load average 22.45 before and 22.45 after | run-output.txt:turbo: first build |
| Q4 With the boundary rule removed from the Nx option, does the forbidden import still fail | Nx without the rule | passes with exit 0 | mutation-without-rule.txt:nx: forbidden import |

## Not tested

- The real workspace: the probe has three tiny packages, so cache and graph costs at 29 projects were not measured.
- pnpm workspaces: the probe used npm workspaces.
- A remote cache, task distribution, generators, and the plugins that infer targets for Next.js, Vite, Jest and Vitest.
- CI behaviour: the Nx daemon was off in the probe and no option ran in a pipeline.
- A TypeScript build of the size of the product's packages.
- Timings on a quiet machine: they were taken at load averages of 20 to 30, and are quoted with them.
- Turborepo's `boundaries` command on any version other than the one pinned in the probe.

## Known differences not measured

- D1: the cost of the project graph and the cache at the size of the real workspace, which has 29 projects and not 3.
- D2: a remote cache and task distribution in a pipeline outside this repository.
- D3: generators and the plugins that infer targets, which the probe's three packages do not use.
- D4: pnpm workspaces against the npm workspaces the probe used.
- D5: behaviour in CI with no daemon and a cold cache.

## Reproduce

Run `tools/probes/monorepo/run.sh`. The committed output of the quoted run is under `tools/probes/monorepo/output/`. Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it, as `file:locator` references separated by semicolons. The files are `run-output.txt` and `mutation-without-rule.txt` and the locator is a text that selects the line.

Run `tools/probes/monorepo/run.sh --without-rule` for the mutation of Q4.

The run needs Node, git and the npm registry; it creates and installs its workspaces under the probe folder. Package versions were taken from the registry: registry read 2026-12-14. Timings come from a shared loaded host and are quoted with the load average.

## Links

- Record 0006, the web framework
- `eslint.config.mjs` and `tools/workspace/cycles.mjs`
