---
id: DT-076
title: Serve every interface element from one package with Storybook as its own service
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-004, DT-008, DT-046, DT-094]
owns: [docs/contracts/interface-package.md, packages/ui/.storybook/**, packages/ui/Dockerfile, packages/ui/src/document/**, packages/ui/src/screens/README.md, apps/web/.storybook/**, apps/web/src/stories/**, compose/storybook.yml, tools/ui/**, docs/design/screens.cut.json, docs/decisions/DT-076.md, docs/prompts/DT-076.md]
must_not_touch: [packages/ui/src/tokens/**, apps/api/**, apps/worker/**, docs/design/prototype/**, docs/design/screens.json]
---
## Goal

Every element and every screen of the interface lives in one package, can be seen in every state in a Storybook that runs as its own service, and both applications take their interface from that package and define none of their own.

## Context

This project requires that Storybook is a service of its own from which the frontend takes all its elements, that every screen and state of the inventory really gets into it, and that the prototype has no part in the application: the prototype is a donor and an explanation of how things work, and nothing imports from it.

The generated workspace ships Storybook inside the web application with sample stories. This ticket moves it, and it owns the paths it removes: the configuration under `apps/web/.storybook/` and the sample stories under `apps/web/src/stories/` are deleted here (if the workspace keeps them elsewhere, the paths in `owns` are corrected before the ticket starts, as the backlog index says for every path). The configuration goes to `packages/ui/.storybook/`, the package gets the target `ui:build-storybook`, and the package's Storybook is built into an image and started by the compose fragment `compose/storybook.yml` on its own port, with a health check that reads the story index. Until this ticket lands the stories of DT-046 are files that nothing builds.

`packages/ui` (created by DT-046 with the tokens and the base components) holds three layers: tokens, base components, and screens. A screen is a component under `packages/ui/src/screens/<application>/<screen>/` that takes its data and its callbacks as properties and knows nothing about the API. The applications `apps/web` and `apps/admin` fetch data, hold routes and pass properties. A ticket that builds a screen adds its directory under `packages/ui/src/screens/` with its stories and wires it in its application.

What an application file may contain. It renders components of the package and of the framework, and nothing else: no intrinsic HTML element, no `style` and no `className`, on its own element or passed to a package component, whose look is chosen through its typed properties. The framework requires `<html>` and `<body>` in the root layout and in the global error page; the allowed form is `RootDocument`, a component this ticket adds under `packages/ui/src/document/`, which renders both and is the only thing a root layout returns. Styling is set up once, in the package: the stylesheet, and the configuration of the utility framework if the workspace uses one, live in `packages/ui`, and an application imports the package's stylesheet in its root layout and holds no stylesheet of its own. One file is allowed, because the framework reads its PostCSS configuration only from the application's own directory: a `postcss.config.*` whose whole content re-exports the configuration of the package.

When this ticket lands, both application trees are still the generated shells of DT-001, with a root layout that renders `<html>` and `<body>`, a generated stylesheet and a styling configuration, and this ticket owns neither tree. The element check therefore judges an application tree only once the ticket that takes it over has landed: `apps/web` from the commit that adds `docs/decisions/DT-041.md`, and `apps/admin` from the commit that adds `docs/decisions/DT-077.md`. Before that it prints the tree as pending and passes. DT-041 and DT-077 each replace the shell's layout, stylesheet and configuration in their own tree, and each runs the check with its tree named on the command line (`node tools/ui/no-local-elements.mjs apps/web`, DT-041 A6 and DT-077 A6), which ignores the pending rule, before it is done.

The inventory `docs/design/screens.json` (DT-004, extended by DT-069) lists every screen and state. Each story declares the inventory state it shows through a `screen` parameter, and `tools/ui/inventory-stories.mjs` compares the two lists in both directions. This ticket is the one owner of that check and of every way a state may be without a story:

- With `--ticket DT-NNN` it covers the states one ticket builds, so that ticket can pass it before the others land.
- Without a filter, in CI, it requires that a building ticket which has at least one story or one declared screen has a story for every state it builds, and it lists the building tickets that have nothing yet as pending.
- With `--final` it allows no pending ticket: every state has a story, or its building ticket is listed in `docs/design/screens.cut.json`. The procedure of DT-098 A8 runs this form.
- A screen leaves the inventory in one way: `node tools/ui/inventory-stories.mjs --cut DT-NNN` adds the ticket to `docs/design/screens.cut.json`, and from then on the check requires that the ticket's states have no story and no built screen, so a cut screen cannot stay half built. No ticket edits the inventory to record a cut. The cuts check of DT-071 A2 fails when a cut ticket that builds a screen is missing from that file.
- An entry marked `api-only` is no screen and has no story.

The checks of this ticket join the pipeline without an edit to it: `tools/ui/product-check.mjs` runs them, and `pnpm run check:product` (DT-001 A8), which CI runs (DT-008 A1), discovers it.

The prototype pages stay where DT-004 puts them, under `docs/design/prototype/`, as documentation. No file under `apps/` or `packages/` imports, copies at build time or links to a file there.

## Acceptance

A1. When `docker compose up --build --wait` has finished, the system shall serve the Storybook of `packages/ui` from its own service, healthy, on its own published port, with the story index reachable and the typography story of DT-046 in it, `pnpm nx run ui:build-storybook` shall exit 0, and `apps/web` and `apps/admin` shall hold no Storybook configuration and no story file. → command: `tools/ui/storybook-service.sh` exits 0 after building the target, reading `index.json` from the service, finding the typography story, and finding no `.storybook` directory and no `*.stories.*` file under `apps/`, and `node tools/submodules/compose-check.mjs` exits 0 with `compose/storybook.yml` declaring its `healthcheck` and a `health.probe` label with the address of the story index (the grammar of DT-001 A6)

A2. If a file under `apps/web` or `apps/admin`, in a tree whose owning ticket has landed or that is named on the command line, renders an intrinsic HTML element, sets `style` or `className` on any element or component, holds a stylesheet or a styling configuration other than a PostCSS configuration that only re-exports the package's, or imports a component from anywhere other than `packages/ui`, the framework or its own application's data and route code, then the system shall fail the check and name the file and the element; a root layout and a global error page that return `RootDocument` from the package shall pass, and a tree whose owning ticket has not landed shall be printed as pending and pass. → test: tools/ui/no-local-elements.spec.mjs::an application file that renders a button of its own, passes a class name to a package component, holds a stylesheet or imports a component from a sibling application fails, a root layout that returns RootDocument and a PostCSS configuration that re-exports the package's pass, one that adds a plugin of its own fails, and a generated shell with html and body in its layout is pending without its ticket's decision fragment and fails with it or with the tree named; and `node tools/ui/no-local-elements.mjs` exits 0 on the tree as it is when this ticket lands

A3. If a state in `docs/design/screens.json` whose `built_by` is a ticket has no story that declares it, or a story declares a state the inventory does not hold, then the system shall fail the check and name the state: for one ticket with `--ticket`; in CI for every building ticket that has begun, with the others listed as pending; and with `--final` for every ticket that is not in `docs/design/screens.cut.json`, while a ticket in that file shall fail the check when one of its states still has a story or a built screen. → test: tools/ui/inventory-stories.spec.mjs::a state without a story and a story without a state each fail by name, an api-only entry needs no story, the ticket filter limits the comparison, a ticket with one story and a missing state fails in CI mode while a ticket with nothing is pending, the final mode fails a pending ticket, and a cut ticket with a leftover story fails

A4. If a file under `apps/` or `packages/` imports from, reads at build time or links to a path under `docs/design/prototype/`, then the system shall fail the check and name the file. → test: tools/ui/prototype-is-a-donor.spec.mjs::an application file that imports a prototype stylesheet fails

A5. When a screen story is opened in the Storybook service, the system shall render it with the tokens of DT-046 and with no request leaving the page, so that a screen in Storybook needs no API. → command: `tools/ui/stories-offline.sh` exits 0 after opening every story in a headless browser with the network blocked and finding no failed render and no outbound request

A6. When CI runs on a commit, the system shall run the element check, the donor check and the inventory check in its CI mode through `pnpm run check:product`, with no edit to the workflow file. → command: `pnpm run check:product` lists `tools/ui/product-check.mjs` among the checks it ran and exits non-zero on a fixture tree where a begun ticket lacks a story; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `interface-package` present, from this ticket's fragment `docs/contracts/interface-package.md` (the format of DT-094 A4), which names the two applications as consumers

## Test plan

The checks are scripts with tests on fixture trees.

A3 reads the story index the build produces, so it sees the stories that exist and no declaration written by hand. `docs/design/screens.cut.json` is a durable record with two readers, both tested: the final mode of this check, and the cuts check of DT-071 A2.

A2 parses the application sources. The rule is strict on purpose: a page file in an application composes screens from the package and passes data, and the first `<div>` or the first class name in an application file is where a second design system begins.

Mutation for A1: start the web application's own Storybook in the fragment; the script goes red on the `.storybook` directory under `apps/`.

Mutation for A2: allow intrinsic elements in files named `layout`; the fixture layout file with a styled header passes and the test goes red. Second mutation: ignore `className` on package components; the fixture that restyles a package button passes and the test goes red. Third mutation: keep a tree pending after its ticket's decision fragment exists; the fixture shell beside the fragment passes and the test goes red.

Mutation for A3: compare in one direction only; the fixture story that names a state the inventory lacks passes and the test goes red. Second mutation: treat a begun ticket as pending; the fixture with one story and a missing state passes in CI mode and the test goes red.

Mutation for A4: check import statements only; the fixture that reads a prototype file in a build script passes and the test goes red.

Mutation for A6: rename the product check file so that discovery misses it; the command no longer lists it and the line goes red.

## Must not

Edit `docs/design/screens.json`. Keep an exemption list other than `docs/design/screens.cut.json`. Let an application hold a stylesheet, a story, or a styling configuration beyond the one re-exporting PostCSS file.

## Out of scope

The tokens, the typeface, the base components and their stories (DT-046). The screens themselves, which the building tickets add (DT-041, DT-048, DT-075, DT-077, DT-079, DT-082, DT-097). The prototype pages and the inventory (DT-004, DT-069). Visual regression screenshots of stories.

## Open questions

- Whether the Storybook service starts with the default compose command. Default: yes, so a reviewer sees every state of every screen without a second command; a measured cost in memory or build time above what the README promises (DT-001 A7) would move it to a profile.
- Visual comparison of stories against the prototype pages. Default: none in the first version; the inventory check ties states to stories by name, and a person compares the look.
