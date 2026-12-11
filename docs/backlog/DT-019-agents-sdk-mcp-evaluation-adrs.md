---
id: DT-019
title: Record the Agents SDK, MCP and evaluation choices with their runs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-002]
owns: [docs/adr/0002-*, docs/adr/0008-*, docs/adr/0013-*, tools/probes/agents-sdk/**, tools/probes/mcp-guard/**, tools/probes/chrf/**, docs/decisions/DT-019.md, docs/prompts/DT-019.md]
must_not_touch: [apps/**, packages/**, docs/adr/0000-template.md]
---
## Goal

The three choices the brief names as hard requirements or asks to be measured (the agents runtime, the MCP door, and the measure of translation quality) each have a record that compares named alternatives and can be re-run.

## Context

The brief requires "at least one stage" built on the OpenAI Agents SDK "with tool calling", names the `openai-agents` package, requires an MCP server that a clean editor can connect to from the README alone, and asks for one measure of translation quality that is measured and reported.

This project requires that every record rests on a run reproducible from this repository; the template and the checker come from DT-002. It also requires one runtime for the backend, so the Agents SDK is the JavaScript one; that the MCP door is authorized; that the official NestJS package for MCP is used although it is new; and it accepts an uncalibrated judge (DECISIONS.md, "An uncalibrated judge").

Records in this ticket: 0002 the OpenAI Agents SDK for JavaScript in the worker against a Python worker with the `openai-agents` package; 0008 MCP over streamable HTTP with personal access tokens through the official NestJS MCP package, against stdio, against a hand-written handler on the protocol SDK, and against OAuth 2.1; 0013 a hand-written evaluation runner against the evaluation frameworks.

Record 0002 must say plainly that the brief names the Python package and why one runtime was kept. It also has to show that the choice does not cost the accounting: every model call of an agent run has to pass through our own gateway, where it is reserved, capped and settled.

## Acceptance

A1. The system shall contain accepted records 0002, 0008 and 0013 that pass the checker from DT-002. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. When `tools/probes/agents-sdk/run.sh` is run, the system shall run an `@openai/agents` Agent with one tool through a custom model provider backed by a scripted fake, and print the number of model calls the provider saw, the number the run reported and the tool calls made, with the SDK's own tracing export off and no connection opened to a non-local host. → command: `tools/probes/agents-sdk/run.sh` exits 0 and prints equal counts and `outbound: 0`

A3. The system shall state in record 0002 that the brief names the `openai-agents` package, which runtime each option adds to the stack, what is lost by choosing the JavaScript SDK, and that every model call of an agent run goes through a model provider we supply, with the rows of A2. → command: `node tools/adr/check.mjs --require 0002 brief-wording,runtimes,what-is-lost,own-model-provider` exits 0

A4. When `tools/probes/mcp-guard/run.sh` is run, the system shall show a request with no token, an unknown token and a blocked account each refused with 401, a hostile origin refused with 403, the official client's `initialize` accepted with a valid token, the official client listing and calling a tool with its JSON-RPC result decoded and matched by id, and a second account receiving its own identity, for each protocol era that the official client library can negotiate on the day of the run. → command: `tools/probes/mcp-guard/run.sh` exits 0 and prints the eight rows per era

A5. The system shall claim in record 0008 only what the specification text says about authorization (it is optional for a server, and the specified scheme is OAuth), shall describe our scheme as a bearer personal access token checked by a guard, shall state which protocol eras the run exercised, shall describe how a file reaches the server from an editor, and shall give the reason for three tools. → command: `node tools/adr/check.mjs --require 0008 spec-claim,token-scheme,eras-tested,file-transfer,tool-surface` exits 0

A6. When `tools/probes/chrf/run.sh` is run, the system shall compute chrF with the repository's implementation and with a reference implementation on the same sample and print a difference under 0.001, and record 0013 shall state that quality is reported as three things: chrF against references, the pass rate of the deterministic numbers-and-identifiers check, and an uncalibrated judge score. → command: `tools/probes/chrf/run.sh` exits 0 with the difference printed

## Test plan

Before the probes this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-019.md`.

Each probe script installs its own dependencies in its folder, starts what it needs, records the process id with its start time or the container id, and stops only what it recorded. No probe in this ticket calls a paid provider: the agents run uses a scripted fake behind the model provider interface.

A2 is the run that backs the brief's hard requirement together with our accounting. If the SDK cannot be driven through a provider we supply, record 0002 says so and the choice is reopened before DT-068 starts.

A4 output is committed next to the script. A run against a real editor client is not part of this record; it belongs to DT-066.

## Out of scope

Implementing the choices: the gateway and the model provider (DT-022, DT-068), the improvement stage (DT-080), the MCP server (DT-042), the evaluation runner (DT-060). The other application-plane records (DT-005, DT-037).

## Open questions

- How a file reaches the server from an editor. Default: the start tool returns an upload address the client sends the file to with one command, and small Markdown may be passed inline as text; an editor client that can attach file bytes to a tool call would change it.
- The brief's literal wording on the agents package. Default: the JavaScript SDK, with the difference stated in record 0002 and in DECISIONS.md under its own heading; a requirement to run the Python package would add a second runtime and a second worker image.
