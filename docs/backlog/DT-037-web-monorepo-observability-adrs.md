---
id: DT-037
title: Record the web framework, monorepo and observability contract choices with their runs
status: proposed
priority: P1
size: M
risk: low
epic: EP-00
depends_on: [DT-002]
owns: [docs/adr/0006-*, docs/adr/0012-*, docs/adr/0015-*, tools/probes/web-framework/**, tools/probes/monorepo/**, tools/probes/observability-contract/**, docs/decisions/DT-037.md, docs/prompts/DT-037.md]
must_not_touch: [apps/**, packages/**, docs/adr/0000-template.md]
---
## Goal

The frontend framework, the monorepo tool and what the service exposes to operations each have a record that compares named alternatives and rests on a run, including the two that the workspace this project began from already ships.

## Context

This project requires that every record rests on a run reproducible from this repository, and says outright that an option being already shipped by the workspace this project began from is no reason for it. The frontend framework and the monorepo tool are both such options, so their records need their own runs, and their decisions state the measured rows for and against each choice and this product's exposure to what was not measured (DT-002 A2). The template and the checker come from DT-002.

The frontend is Next.js and the monorepo tool is Nx. The observability stack and the delivery pipeline are operated outside this repository and are described without naming any product or service.

Records in this ticket: 0006 Next.js against a single-page app served by the API and against server-rendered templates; 0012 Nx against plain workspaces and Turborepo; 0015 an observability contract in the repository (structured logs with a trace id, health endpoints, metrics, an on-call view, a runbook) against a monitoring stack shipped in compose.

## Acceptance

A1. The system shall contain accepted records 0006, 0012 and 0015 that pass the checker from DT-002. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. When `tools/probes/web-framework/run.sh` is run, the system shall build the same two pages (a sign-in page and a protected page that shows progress from an event stream) in each of the three options and print per option whether the protected page is refused before any script runs when no session cookie is sent, the size of the client bundle, and the build time, and record 0006 shall rest on those rows and state what the chosen option makes worse. → command: `tools/probes/web-framework/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0006` reports no difference

A3. When `tools/probes/monorepo/run.sh` is run, the system shall create the same three-package workspace under each of the three options and print per option whether a forbidden import between packages fails a check, how many packages are tested after a change to one leaf package, and the time of a second build with nothing changed, and record 0012 shall rest on those rows and state what the chosen option makes worse. → command: `tools/probes/monorepo/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0012` reports no difference

A4. When `tools/probes/observability-contract/run.sh` is run, the system shall start a minimal service with the contract and print that one trace id appears on the HTTP request, on the queued job and on the log lines of the handler, that the metrics endpoint parses in the open text format, and the memory and start time that a monitoring stack added to compose would cost next to them. → command: `tools/probes/observability-contract/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0015` reports no difference

A5. The system shall describe in record 0015 what this repository exposes to operations (structured logs with a trace id, health endpoints, metrics, an on-call view, a runbook) and shall state that the observability stack and the delivery pipeline are operated outside this repository, with no product or service name. → command: `node tools/adr/check.mjs --require 0015 exposed-signals,outside-repository` exits 0

## Test plan

Before the probes this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-037.md`.

Each probe script works in its own folder, installs its own dependencies, records the id of every container or process it starts with the start time, and stops only what it recorded. Build times are compared within the tolerance the record states, with the machine and the load average next to them; the yes and no columns and the package counts are compared exactly.

Mutation for A4: drop the trace id when the job is put on the queue; the run goes red on the handler's log lines.

Mutation for A3: remove the boundary rule from the chosen option's configuration; the forbidden import row goes red.

The checker's rule that a probe directory serves one record (DT-002) applies: the three runs here are separate folders.

## Out of scope

Building the web interface (DT-041). The generators and barrels of the workspace (DT-007). Logs, health, metrics and the runbook themselves (DT-063). The other application-plane records (DT-005, DT-019).

## Open questions

- Whether a run can turn over this late a choice the workspace already ships. Default: the records report what the rows show; if an alternative wins on every row, the record says so and names the cost of switching as the reason to stay or the reason to switch.
