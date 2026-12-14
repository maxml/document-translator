---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---
# 0002 Agents runtime: the OpenAI Agents SDK for JavaScript in the worker, not the Python package

## Context and problem statement

The brief requires at least one stage built on the OpenAI Agents SDK with tool calling, and names the Python package `openai-agents`. Everything else in this service is TypeScript on Node: the API, the worker, the queue, the ledger and the gateway through which every model call is reserved, capped and settled.

Two things have to be true of whichever runtime is chosen. The stage must be an agent run with tool calls in the SDK's own sense, and every model call of that run must pass through our gateway, so that the cap on the cost of a document holds and a killed run does not pay twice.

What the code does today, read from the repository on the day of this record. `packages/improve/src/step.ts` builds an `Agent` of the JavaScript package `@openai/agents` (pinned at 0.23.2, registry read 2026-12-14) with four read-only tools, `get_neighbours`, `lookup_term`, `check_translation` and `propose_edit`, and runs it with one `Runner` created with `tracingDisabled: true`. The agent's model is not a name for the SDK to resolve: it is the object returned by `createGatewayModel` in `packages/llm/src/agents-provider/model.ts`, whose `getResponse` calls `gateway.complete` and nothing else. Streaming is refused by that model. The worker registers the step after the engine, and without a provider key the step is skipped and says so.

## Decision drivers

- The brief's hard requirement: an agent run with tool calling on the Agents SDK.
- One runtime for the backend, so that the stage shares the worker's transaction, ledger and budget code.
- Every model call of an agent run goes through our gateway.
- The SDK makes no connection of its own, including for tracing.
- Fewest runtimes and images in the compose file.

## Considered options

- The JavaScript SDK, `@openai/agents`, inside the worker
- A Python worker with the `openai-agents` package named in the brief
- A hand-written tool loop with no SDK

## Decision outcome

Chosen option: the JavaScript SDK inside the worker, because in the run the SDK was driven through a model that we supply with equal call counts and no connection to a non-local host, and because the code already supplies the gateway as that model. The Python package was not run as an agent; only its install size was measured. The brief names the Python package, and this record says so below.

- Deciding difference, Q1 to Q3: the SDK can be given a model object or a provider of our own, the run reports as many model calls as the model saw, the tool runs once, and the process makes no connection to a non-local host with tracing off.
- Deciding difference, Q4: the JavaScript option adds no runtime to the stack; the Python option adds an interpreter and a second worker image.
- What would make us revisit: a requirement to run the Python package itself, or a defect in the JavaScript SDK that the supplied model cannot work around.

### Consequences

- Good, the stage runs in the worker process and shares its fenced ledger write, so a stored turn is replayed after a kill and sends nothing (the code's `replay` and `store` options).
- Good, no second runtime, no second set of tests and no network hop inside the unit of recovery.
- Bad, the package named in the brief is not the package used; a reader who checks for `openai-agents` finds `@openai/agents`.
- Bad, a model adapter of our own has to be kept in step with the SDK's `Model` interface (Q2).
- Bad, tracing is off by one option on one `Runner`: a second `Runner` created without it would try to export traces when a key is present (Q3).

### Measured rows for the choice

- Q1: `provider on the runner: model calls the provider saw: 2`; `provider on the runner: model calls the run reported: 2`; `provider on the runner: tool calls made: 1`.
- Q2: `model object on the agent: model calls the provider saw: 2`; `model object on the agent: model calls the run reported: 2`; `model object on the agent: tool calls made: 1`. This is the form the code uses.
- Q3: `outbound: 0` with tracing off, and a control that left tracing on attempted 3 connections to a non-local host, so the counter does see an attempt.
- Q4: the JavaScript option adds 0 runtimes; its install is 96948 KiB.

### Measured rows against the choice

- Q4: the Python option installed in a throwaway environment is 109428 KiB, larger than the JavaScript install by 12480 KiB, so install size does not count against the JavaScript option; what counts against it is Q5.
- Q5: the package named in the brief was not run as an agent, so that this record cannot say the two runtimes behave alike on our questions.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-068; the gateway model against a real provider answer (tool calls in a real reply, usage fields)
- D2: exposed (yes); ticket: DT-068; features of the Python package that the JavaScript package lacks
- D3: exposed (no); ticket: DT-022; a hand-written tool loop
- D4: exposed (yes); ticket: DT-068; a new release of the SDK changing its model interface

### Brief wording

The brief says the stage is built on the OpenAI Agents SDK and names the Python package `openai-agents`. This service uses the JavaScript package of the same SDK. The difference is stated here and in DECISIONS.md under its own heading, and a requirement to run the Python package itself would reopen this record.

### Runtimes

The JavaScript option adds no runtime: the worker already runs on Node (Q4). The Python option adds one interpreter and, in a compose file with one image per runtime, a second worker image; the stage would then reach the ledger and the budget across a network hop, which is a second place where a killed call can be paid for and lost.

### What is lost

Choosing the JavaScript SDK loses the literal match with the brief's package name. It also loses whatever the Python package offers that the JavaScript package lacks; no run here compared the two feature lists, and the JavaScript SDK's own documentation index, read 2026-12-14, states no difference from the Python SDK. The loss that was found while building the stage was one adapter, the gateway model; nothing else the JavaScript package lacked turned up.

### Own model provider

Every model call of an agent run goes through a model that we supply. In the code the SDK is given the object from `createGatewayModel`, which calls the gateway's `complete` for each turn, so the call is reserved, priced, capped and settled like any other; the SDK builds no client of its own. The probe shows the two ways to supply it, a provider on the `Runner` and a model object on the `Agent`, with equal counts (Q1, Q2), and shows that with tracing off no connection leaves the process (Q3).

## Pros and cons of the options

### The JavaScript SDK inside the worker

- Good, one runtime, and the model object is ours (Q1, Q2, Q3).
- Bad, the package differs from the one the brief names (Brief wording).

### A Python worker with the openai-agents package

- Good, it is the package the brief names.
- Bad, it adds an interpreter and a second worker image (Q4), and it was not run as an agent here.
- Rejected because: it adds a second runtime and a network hop inside the unit of recovery, against the drivers of one runtime and of every model call passing through our gateway, and it was not run.

### A hand-written tool loop with no SDK

- Good, no dependency on the SDK's release cadence.
- Bad, the brief asks for the SDK, so this would fail the first driver (D3).
- Rejected because: it does not meet the brief's requirement of a stage built on the Agents SDK.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Can the SDK be driven through a model provider supplied on the Runner, with the same counts of model calls seen and reported (probe agents-sdk, part A) | JavaScript SDK | the provider saw 2 calls, the run reported 2, 1 tool call made | agents-sdk/run-output.txt:provider on the runner: model calls; agents-sdk/run-output.txt:provider on the runner: tool calls |
| Q2 The same, with the model object on the Agent, the way the code passes the gateway model | JavaScript SDK | the provider saw 2 calls, the run reported 2, 1 tool call made | agents-sdk/run-output.txt:model object on the agent: model calls; agents-sdk/run-output.txt:model object on the agent: tool calls |
| Q3 Does the process connect to a non-local host with tracing off, and does the counter see an attempt when tracing is on | JavaScript SDK | outbound 0; the control attempted 3 connections to a non-local host | agents-sdk/run-output.txt:outbound:; agents-sdk/run-output.txt:control, tracing export |
| Q4 What does each option add to the stack (part B) | JavaScript SDK and Python package | 0 runtimes added by JavaScript, install 96948 KiB; Python installed 109428 KiB | agents-sdk/run-output.txt:javascript option; agents-sdk/run-output.txt:python option: install size |
| Q5 Was the Python package run as an agent | Python package | not run; only its install size was measured | agents-sdk/run-output.txt:python option: runtimes |

## Not tested

- The Python package run as an agent, with tool calls, through a model of our own.
- A real provider answer through the gateway model; the manual file `packages/improve/live/smoke.live.ts` has not been run.
- Streaming and the SDK's other features.
- Behaviour of the SDK after a release newer than the pinned one.

## Known differences not measured

- D1: the gateway model against a real provider answer: the probe uses a scripted fake, so tool calls and usage fields of a real reply are not measured.
- D2: features of the Python package that the JavaScript package lacks: the two feature lists were not compared.
- D3: a hand-written tool loop: not run, and it fails the brief's requirement by reasoning.
- D4: a later release of the SDK changing its model interface: the version is pinned and no later one was run.

## Reproduce

Run `tools/probes/agents-sdk/run.sh`. The committed output of the quoted run is under `tools/probes/agents-sdk/output/`. Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it, as `file:locator` references separated by semicolons.

The run needs Node, npm and, for the install sizes, Python 3 with `venv`. It starts no server and refuses to start when the load average is 20 or above (quoted run: load 19.78 at start). Package versions in the quoted run were taken from the registry: registry read 2026-12-14.

## Links

- DECISIONS.md, "The Agents SDK in JavaScript"
- Record 0011, the ledger that the gateway writes
- `packages/llm/src/agents-provider/model.ts` and `packages/improve/src/step.ts`
