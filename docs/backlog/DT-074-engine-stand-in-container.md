---
id: DT-074
title: Provide an engine stand-in container for end-to-end runs
status: proposed
priority: P0
size: S
risk: low
epic: EP-02
depends_on: [DT-028]
owns: [services/engine-stand-in/**, compose/overrides/engine-stand-in.yml, docs/decisions/DT-074.md, docs/prompts/DT-074.md]
must_not_touch: [services/translate-engine/**, packages/engine/**]
---
## Goal

End-to-end runs against the compose stack can replace the real translation engine with a small container that answers the same HTTP contract at once, records every request and can be told to fail.

## Context

The in-process fake of DT-028 serves unit and integration tests. The runs that kill containers (DT-047, DT-073), the browser runs (DT-041) and the MCP runs (DT-066) drive the whole stack, where the engine is a separate container. The real engine image is large and slow to start, so the push pipeline uses a stand-in and the nightly run uses the real engine.

The stand-in is selected with a compose override file. The default stack never contains it.

## Acceptance

A1. The system shall build a container that serves the routes the engine adapter calls (translate, languages, detect and health) and returns for a given input the same marked translation every time, and the adapter's contract tests from DT-028 shall pass against it. → command: `services/engine-stand-in/contract.sh` exits 0 after running the adapter contract tests against the built container

A2. When the stack is started with `-f docker-compose.yml -f compose/overrides/engine-stand-in.yml`, the system shall be healthy with the stand-in in place of the engine, the stand-in shall list every request it received at a log route, and the default stack shall contain no stand-in service. → command: `services/engine-stand-in/stack.sh` exits 0 after translating a fixture through the API, reading the request count from the log route, and confirming `docker compose config --services` without the override lists no stand-in

A3. When a failure is scripted through the stand-in's control route (a 5xx, a 429, a hung response, or a delay per request), the system shall answer the next matching requests that way, and the control route shall be reachable only from the internal compose network. → test: services/engine-stand-in/control.spec.mjs::scripted failures are served and the control route is not published on the host

## Test plan

The contract script reuses the test file of DT-028 with the engine address pointed at the stand-in, so the two cannot drift apart silently: a change to the adapter contract that the stand-in does not follow turns A1 red.

The request log is the record the kill scripts read to count engine requests after a restart; A2 is its reader test.

## Out of scope

Translation quality of any kind: the output is a marked copy of the input. A stand-in for the PDF engine (DT-059 carries its own). The scripts that use the stand-in (DT-047, DT-073, DT-041, DT-066).

## Open questions

- Whether the request log survives a restart of the stand-in. Default: yes, it is kept on a volume, because the kill-stack run restarts every container and still counts requests made before the kill.
