---
id: DT-070
title: Write the README so a reviewer can run, verify and question the service from it alone
status: proposed
priority: P0
size: M
risk: high
epic: EP-08
depends_on: [DT-005, DT-012, DT-013, DT-014, DT-015, DT-016, DT-019, DT-030, DT-037, DT-041, DT-054, DT-063, DT-065, DT-066, DT-071, DT-072, DT-073, DT-080, DT-094]
owns: [README.md, tools/readme/**, docs/samples/**, docs/decisions/DT-070.md, docs/prompts/DT-070.md]
must_not_touch: [PROMPTS.md, DECISIONS.md, docs/mcp.md, apps/**, packages/**]
---
## Goal

A reviewer who has only the README can clone and start the stack, translate a PDF, connect the MCP server from a clean editor, break the service on purpose, and find the reason behind each design choice.

## Context

The brief requires a README with "architecture, the decisions behind it, and a testing guide", the exact MCP configuration with "a three-step verification recipe", an explanation of why the agent sits where it does "and not elsewhere", a statement of who the product is for, and three acceptance criteria of our own. The reviewers then "go through the features you describe in the README", so every feature named here is a promise that gets tested.

Sentences this file must carry, each with its reason in DECISIONS.md. "Who this is for": the audience is people who run one YouTube channel in several languages. "An existing project handles PDF, attached as a submodule": the exact clone command with submodules. "A YouTube link may not work from a cloud machine": a link may fail on a cloud machine, and file upload is the path that works. "Our own translation engine, because YouTube's auto-translated captions cannot be relied on": requests for auto-translated captions were refused with HTTP 429 three times out of three, which is why the service runs its own engine, and this is stated where a reader sees it. "Machine translation does the translating, the LLM improves it": the README says this next to the brief's wording. "Accounts in the first version": an upload confirmed as malicious blocks the account, so the README tells a reviewer who uploads the antivirus test file what happens and how the block is lifted. The observability stack and the delivery pipeline exist outside this repository and are described without names.

Runs after, when they ship: DT-003, DT-009, DT-011, DT-032, DT-048, DT-052, DT-053, DT-026, DT-062, DT-077, DT-079, DT-097. Each of them may be cut (see the cut line in the backlog index), and the README must then say so and promise nothing that was not built. `tools/readme/check.mjs` reads the list of cut tickets that DT-071 A2 maintains and, for each statement tied to one of them, requires the cut form in place of the shipped form:

- DT-003 cut: A2 accepts the architecture as text with one Mermaid diagram written in the README, and the check no longer requires the rendered diagrams.
- DT-009 cut: A2 links every record that exists; the database, data access and test runner choices are stated in one sentence each with the probe directory that decided them.
- DT-032 and DT-011 cut: the two YouTube statements of A5 are replaced by one sentence saying that a link is not accepted in this version and that a subtitle or Markdown file is uploaded; the audience sentence stays.
- DT-052 cut: the scanner statement of A5 becomes "uploads are checked for type, structure and size and are not scanned for malware", and the block statement is dropped with DT-053.
- DT-053 cut with DT-052 shipped: the statement becomes "a file the scanner matches is deleted and refused; no account is blocked", and the lift steps are dropped.
- DT-062 cut: the testing guide of A4 lists no file attack suite, and names the per-ticket tests that cover hostile files.
- DT-077 cut: the README names no administrator application and no address for it; shipped, the quick start names its address and how the first administrator is created. DT-079 cut: the README does not mention a Settings screen. DT-026 cut: the README says that every translation runs with the system glossary and names no glossary of the account. DT-048 cut: the README names no history screen and no tokens screen, and the token is created with the command of DT-066 alone. DT-097 cut: the README names no glossary screen and no glossary choice on the form.

The README is the runbook: how to build, run, configure, test and troubleshoot. The brief also asks it for the architecture and the decisions, so it has a short section for each that names the components, the two doors and the main decisions and links to where the full text lives: `memory/architecture/README.md` for the architecture, the ADR index for the reasons, and `docs/README.md` as the index of everything else (DT-094, whose A5 checks the length of those two sections and the links). The README names the services a reviewer can open after the start command, each with its address: the translator, the administrator application (DT-077) and the Storybook of the interface package (DT-076).

Commands in the README are executed by a script, so a command that stops working turns a check red before a reviewer finds it.

The README exists already: it was written ahead of the code, with the marker `TODO(placeholder)` on every part that is not true yet. No ticket creates it. DT-001 fills in the clone and start commands and the footprint numbers, and this ticket updates every other section to what was built and removes the markers; a section that stays untrue because its ticket was cut is rewritten in the cut form above. The check of DT-071 A8 fails while one marker is left.

## Acceptance

A1. When the quick start commands are extracted from the README and run in an empty directory, the system shall clone with submodules, copy `.env.example` to `.env`, start with `docker compose up --build` and translate the sample PDF and the sample Markdown file, with no step that is not written in the README. → command: `tools/readme/run-blocks.sh quickstart` exits 0

A2. The system shall state in the README who the product is for, show the architecture with both doors on one core (the diagrams of DT-003 when it shipped, text and one Mermaid diagram otherwise), link every decision record that exists, and explain where the agent stage sits, why an agent earns its place there over a plain completion, and why the translating itself is not done by a model although the brief's minimum product says "using an LLM". → command: `node tools/readme/check.mjs --sections audience,architecture,decisions,agent-placement,engine-versus-llm` exits 0

A3. The system shall give in the README the command that creates a personal access token without the web interface, the exact MCP configuration for Claude Code and for Cursor, and the three verification steps, identical to `docs/mcp.md`, and the steps shall pass against the running stack starting from that token command. → command: `node tools/readme/check.mjs --same-as docs/mcp.md mcp` exits 0, and `tools/e2e/mcp/run.sh` exits 0

A4. The system shall give a testing guide with one command per suite (unit, integration, kill and restart of the worker, kill and restart of the stack, PDF recovery, file attacks, load, quality evaluation), and each command shall either run in CI or be marked manual with the reason and the expected duration. → command: `tools/readme/run-blocks.sh testing --dry-run` exits 0 and lists each command with `ci` or `manual`

A5. The system shall state in the README, each as its own sentence that the check can find, in its shipped form or, for a statement tied to a cut ticket, in the cut form listed in Context: the limitation of the YouTube link path on cloud addresses with file upload as the fallback; that requests for auto-translated captions were refused with HTTP 429 three times out of three and that this is why the service runs its own translation engine; every external data flow (the model provider for improvement and chat, and the hosted engine when it is enabled); that the scanner finds known signatures and nothing else; that an upload matched by the scanner, the standard antivirus test file included, is deleted and blocks the account, and how an administrator lifts the block (the administrator variables and the route); that the copyleft components run unmodified in their own containers, that we believe this is aggregation, and that this is not legal advice; that the project is an assessment and is not affiliated with the company; the stricter sandbox runtime as a one-line option; the PDF cases known to come out badly; that the PDF engine, on an open network, contacts `mobile.events.data.microsoft.com:443` once per run, and that the internal network it runs on here blocks that call; that this version runs one worker container, because the PDF engine's internal network has the worker as its only other member; that a flagged block of a PDF gets one improvement attempt inside a time budget set by the engine's translator timeout, and otherwise keeps its checked machine translation and is listed as not improved; that a kill late in a 200-page PDF costs the layout time of the whole document again, with the total time measured for a kill at 75 percent and the job deadline it was measured against (DT-065 A5); the measured memory, disk and first-build time of the full stack with the machine they were measured on. → command: `node tools/readme/check.mjs --statements` exits 0 and lists fourteen statements found, each marked `shipped` or `cut`

A6. The system shall state the three product acceptance criteria in the README, each with the command that proves it. → command: `node tools/readme/check.mjs --acceptance` exits 0, and `tools/acceptance/run.sh` exits 0

A7. If the README describes a feature that has no entry in `tools/readme/features.json` with a command that exercises it, then the system shall fail the check and name the feature heading. → test: tools/readme/check.spec.mjs::a feature heading without a command fails

A8. If the README carries a number that the assembled DECISIONS.md does not carry with its source, or the name of a product or service that is not part of this repository and is not required to run it, then the system shall fail the check and name the line. → command: `node tools/readme/check.mjs --no-private --numbers-from DECISIONS.md` exits 0

## Test plan

`run-blocks.sh` extracts fenced blocks that carry a tag in their info string and runs them in a temporary directory against a fresh clone of the current commit. The quick start run needs Docker and network and takes the time of a first build; it runs in CI on the default branch and before submission.

`tools/readme/features.json` is a durable record with a reader: DT-098 walks it and runs every command, which is how "every feature the README describes is exercised once" becomes checkable.

The block-lift sentence of A5 is executed: the tagged block signs in as the administrator created from the environment variables, calls the lift route of DT-053 with a reason, and the account's next request succeeds.

The footprint numbers of A5 come from the script DT-001 ships in `tools/footprint/`; the check compares the README's figures with that script's last saved output.

Mutation for A1: delete the start command from the README; the quick start run goes red.

Mutation for A3: change one character of the MCP configuration in the README, or delete the token command; the comparison with `docs/mcp.md` goes red.

Mutation for A5: remove the sentence that ties the refusals to running our own engine; the statements check goes red with thirteen found. Second mutation: list DT-052 as cut and keep the shipped scanner sentence; the check goes red and names the statement.

The telemetry sentence of A5 rests on the run in `tools/probes/pdf-engine/` (DT-014) and on the network test of DT-030 A3. The one-worker sentence rests on the same test, which prints one engine and one worker as the only members. The improvement sentence rests on DT-038 A6, and its budget figure is read from the deadlines module. The worst-case sentence quotes the total that `tools/e2e/pdf-recovery/large.sh --kill-at 75` printed in its last saved run, and the check compares the README's figure with that output; if that run ended `failed`, the sentence says so and DECISIONS.md carries the acceptance of it. The check has a fixture per cut form, so a cut never leaves the README promising the cut feature.

Mutation for A8: put a latency figure into the README that DECISIONS.md does not hold; the numbers check goes red.

## Must not

Describe a feature that is cut or deferred as present. Promise the YouTube link path without the limitation next to it. Publish a number that DECISIONS.md does not carry with its source. Say who works on this repository or how that work is organised.

## Out of scope

PROMPTS.md and DECISIONS.md (DT-071). The content of `docs/mcp.md` and the token command itself (DT-066, DT-049). The diagrams themselves (DT-003). The lift route (DT-053).

## Open questions

- Sample documents shipped for the quick start. Default: one short PDF and one Markdown transcript under `docs/samples/`, both written for this repository so that no third-party text is redistributed; a public-domain source with a clear licence would be the only reason to change this.
- Language of the README. Default: English only.
- Whether a clone without submodules is mentioned. Default: one sentence saying that it starts as well and that the submodules hold the source of the pinned parts; it changes only if a later ticket makes a build step read submodule content.
