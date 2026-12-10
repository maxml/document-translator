# Backlog index

Every ticket has a file. There are 80 tickets in nine epics: 75 are scheduled before the deadline of 2026-12-12, four are written down and not scheduled (marked "deferred"), and one is dropped. Each ticket is one branch and one pull request. The format of a ticket is described in [README.md](README.md).

## How to read the tables

The column "Needed for" says why a ticket exists.

- `brief`: a requirement of the assessment brief cannot be met without it, or a ticket marked `brief` depends on it.
- `project`: a requirement this project set for itself asks for it (DECISIONS.md states those), and the brief's wording alone would be met without it.
- `if time`: valuable, and the submission stands without it. The reason is given under the table.
- `deferred`: status `proposed`, priority P3, not scheduled before submission.
- `dropped`: retired, with the reason in the ticket.

In acceptance items "the system" means the repository and the running stack together: the code, the containers, the scripts and the documents the ticket owns.

`depends_on` in a ticket names what the ticket cannot be built without. Four tickets (DT-063, DT-070, DT-071, DT-098) also describe or exercise work that may be cut. Each of them carries a sentence in its Context that begins "Runs after, when they ship" and says how its acceptance lines change when one of those tickets is cut. The waves below treat those tickets as predecessors; the cut line does not.

## Assumptions and conventions every ticket relies on

The paths in the tickets (`apps/api`, `apps/worker`, `apps/web`, `packages/*`) assume the layout of the upgraded starter the project begins from. DT-001 does not start before that starter is delivered; if its layout differs, the paths in `owns` are corrected in one pass before any other ticket starts.

One ticket owns one package or one folder. Files that several tickets would otherwise edit are generated and are never edited by hand: the lock file, `.env.example`, the barrels, the ADR index, and `PROMPTS.md` and `DECISIONS.md`, which are assembled from per-ticket fragments. DT-007 sets this up. The barrels discover, by path convention: API modules and API start-up checks, worker handlers and worker start-up hooks, format adapters, upload inspectors, MCP tools, error catalogue files, intake extension points (source kinds, request fields, output renditions), post-engine steps, and web navigation entries and job page panels. A ticket adds a directory that follows the convention and runs the generator.

Error codes live in one file per domain, each with a sibling file of user-facing messages from which the message table of the design is generated. Database schema lives in one file per domain with its own migration directory, and each directory declares what it comes after. Compose services live in one fragment per service, each with its own volumes. No application container mounts the Docker socket: the PDF engine, the parser sandbox and the scanner are long-lived services, and a run inside them is a child process whose record, with a random token, is committed before the process is started (DT-059 A1).

Five rules hold for every worker handler, and each sits on one object that the handler cannot go around.

- No write of a handler's result commits unless the handler still holds its queue item at the attempt it fetched. Ledger events, turns, bridged blocks, memo entries, unit results, job events written by handlers, upload verdicts, transcripts, handler-written run rows and completion take the transaction handle that only `fencedWrite` constructs (DT-021 A5, DT-018 A8). A few writes are deliberately outside it, each with a guard of its own: the memo claim and its release (lease, holder and claim id), run rows closed by a reaper (token and recorded attempt), upload rows in `receiving` (lease and conditional move), and the delivery and failure counts the runtime keeps. An output object is written under a key that contains the attempt and is visible only through a fenced row. DT-057 holds both lists, and its architecture check fails a write that is on neither (DT-057 A8). No unique key is relied on to stop a stale worker.
- A child process belongs to the attempt that requested it. Its run row records that attempt, a run whose attempt is no longer the active one is ended by its token even while a newer delivery of the same item is alive (DT-059 A3), and the PDF bridge serves a call only for the token of the run of the active attempt (DT-038 A4, DT-039 A8).
- The kinds of queue item are a registry: a handler directory exports its kind and the worker barrel registers it (DT-021 A3). No ticket edits the queue package to add a kind.
- What happens to a call that was reserved and never settled is decided by the call's stage, declared where the call is made: engine stages resend, paid stages apply the outcome-unknown rule. A stage without a policy cannot reserve (DT-018 A2).
- Every deadline and lease lives in one module, and one start-up check validates all relations between them (DT-057 A6). Packages take their deadline as an argument. The shipped values are a table in DT-057: base values with their source, and derived values computed from them, among them the PDF run, handler and job deadlines as functions of the page count and the improvement budget of a PDF bridge call, which is what the engine's translator timeout of 300 seconds leaves.

Every engine call and every model call has exactly one `reserved` and one `settled` event; a unit or block served from the memo or from another caller's in-flight call writes no ledger rows and records where its text came from (DT-024 A2, DT-029 A5).

Where a ticket says "per ADR NNNN", the property in the acceptance item is fixed and the technology that delivers it is chosen by a recorded run in that decision record. Settled by completed runs and named in the tickets: Express under NestJS (ADR 0001), Drizzle (ADR 0005), Vitest (ADR 0014), and the use of the PDF engine (ADR 0023: one pass, a PDF is one unit of recovery, placeholders of the single shape `{vN}` with no extra protection, an internal network with no route out). Still open and written as "per ADR": the transcript tool pin (ADR 0018), the unit size values (ADR 0019), the file path from an editor (ADR 0008) and the queue's liveness mechanism (ADR 0004).

## EP-00 Foundation

The repository starts with one command, shared files are generated, the decisions are recorded with runs anyone can repeat, and every screen is drawn before it is built.

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-001](DT-001-bootstrap-repository.md) | Bootstrap the repository from the upgraded starter so one command starts the stack | proposed | P0 | M | none | brief |
| [DT-007](DT-007-generators-and-conventions.md) | Generate the shared files and discover modules by convention | proposed | P0 | M | DT-001 | brief |
| [DT-008](DT-008-ci-with-network-block.md) | Run the checks in CI with the network blocked | proposed | P0 | S | DT-007 | brief |
| [DT-002](DT-002-technology-adrs.md) | Set up the ADR framework and record the queue and ledger choices with reproducible runs | proposed | P0 | M | none | brief |
| [DT-009](DT-009-database-data-access-test-runner-adrs.md) | Record the database, data access and test runner choices with their runs | proposed | P0 | M | DT-002 | project |
| [DT-016](DT-016-file-storage-adr.md) | Record the file storage choice with its run | proposed | P1 | S | DT-002 | brief |
| [DT-005](DT-005-application-adrs.md) | Record the HTTP adapter, progress delivery and session choices with their runs | proposed | P0 | M | DT-002 | brief |
| [DT-019](DT-019-agents-sdk-mcp-evaluation-adrs.md) | Record the Agents SDK, MCP and evaluation choices with their runs | proposed | P0 | M | DT-002 | brief |
| [DT-037](DT-037-web-monorepo-observability-adrs.md) | Record the web framework, monorepo and observability contract choices with their runs | proposed | P1 | M | DT-002 | brief |
| [DT-006](DT-006-version-freshness-check.md) | Check every pinned version against the registry on the day | proposed | P1 | M | DT-001 | project |
| [DT-003](DT-003-architecture-diagrams.md) | Add architecture diagrams rendered with archify | proposed | P2 | M | DT-001, DT-002 | if time |
| [DT-046](DT-046-brand-tokens.md) | Define the Stark design tokens and a typeface that covers Cyrillic | proposed | P1 | M | DT-001 | brief |
| [DT-004](DT-004-screen-prototype.md) | Build a clickable prototype of the core screens next to the design document | proposed | P0 | M | DT-007, DT-046 | brief |
| [DT-069](DT-069-prototype-remaining-screens.md) | Prototype the remaining screens and assign each to the ticket that builds it | proposed | P2 | M | DT-004 | if time |

The record tickets marked `brief` are so because a `brief` ticket depends on the record they write. DT-003 is `if time` because the README can show the architecture as text and one Mermaid diagram. DT-069 is `if time` because it serves DT-048 and DT-082.

## EP-01 Investigation records

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-010](DT-010-investigate-llm-provider.md) | Investigate a free or trial LLM provider usable behind the OpenAI interface | dropped | P3 | S | none | dropped |
| [DT-011](DT-011-investigate-youtube-transcripts.md) | Record how a timed transcript is obtained from a YouTube link | proposed | P1 | M | DT-002 | project |
| [DT-012](DT-012-investigate-chunking-and-context.md) | Record how a long document is split into units and kept coherent across the seams | proposed | P1 | M | DT-002 | brief |
| [DT-013](DT-013-investigate-untrusted-uploads.md) | Record the upload quarantine, parser isolation and load test tool choices with their runs | proposed | P1 | M | DT-002 | brief |
| [DT-056](DT-056-file-attack-plan.md) | Publish the file attack plan with one expected code per case | proposed | P1 | S | DT-013 | brief |
| [DT-014](DT-014-investigate-pdf-roundtrip.md) | Record the choice of an existing PDF engine with the runs that decide how it is used | proposed | P0 | M | DT-002 | brief |
| [DT-015](DT-015-record-translation-engine.md) | Record the translation engine and request memoization decisions with their runs | proposed | P1 | M | DT-002 | brief |

DT-010 is dropped because the translator is a machine translation engine and the model provider is the real one behind an interface with a fake; what remained of its scope moved to DT-015, DT-022 and DT-064. DT-011 has the marking of DT-032, which consumes its record.

## EP-02 Walking skeleton

The thinnest path that is real end to end: a Markdown file goes in through the web door, is translated unit by unit, the worker is killed in the middle of a call, and the job finishes without sending a settled unit again. DT-047 is the proof and DT-073 repeats it for a whole-stack kill.

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-020](DT-020-core-data-model.md) | Create the core data model for jobs, documents, units and job events | proposed | P0 | M | DT-001 | brief |
| [DT-018](DT-018-ledger-and-budget-cap.md) | Add the append-only ledger with reservations and a per-document budget cap | proposed | P0 | M | DT-020 | brief |
| [DT-021](DT-021-durable-queue-and-worker.md) | Put work on a durable queue in the caller's transaction | proposed | P0 | M | DT-018, DT-007 | brief |
| [DT-057](DT-057-worker-runtime-kill-stale-stop.md) | Keep work safe across killed, stale and stopped workers | proposed | P0 | M | DT-021 | brief |
| [DT-017](DT-017-file-store-on-volumes.md) | Store files behind one interface on named volumes | proposed | P1 | M | DT-001, DT-016 | brief |
| [DT-027](DT-027-internal-document-structure.md) | Define the one internal document structure every format converts into | proposed | P0 | M | DT-001, DT-020 | brief |
| [DT-036](DT-036-format-port-and-markdown-adapter.md) | Add the format port and the Markdown adapter as the second format | proposed | P0 | M | DT-027, DT-007 | brief |
| [DT-028](DT-028-translation-engine-container-and-adapter.md) | Run the translation engine as a pinned container behind an adapter | proposed | P0 | M | DT-001, DT-015 | brief |
| [DT-074](DT-074-engine-stand-in-container.md) | Provide an engine stand-in container for end-to-end runs | proposed | P0 | S | DT-028 | brief |
| [DT-029](DT-029-memoized-engine-requests.md) | Memoize engine requests so the same request is never sent twice | proposed | P0 | M | DT-018, DT-020, DT-021, DT-028 | brief |
| [DT-023](DT-023-translation-units.md) | Split a document into translation units with a hard size limit | proposed | P0 | S | DT-027, DT-012 | brief |
| [DT-058](DT-058-accepted-translation-check.md) | Accept a translation only when its numbers and identifiers survive | proposed | P0 | M | DT-027, DT-012 | brief |
| [DT-043](DT-043-accounts-role-and-blocked-at.md) | Carry accounts over with role and blocked-at | proposed | P0 | M | DT-020 | brief |
| [DT-045](DT-045-one-intake-function.md) | Put one intake function under both doors | proposed | P0 | M | DT-017, DT-021, DT-036, DT-043 | brief |
| [DT-024](DT-024-translation-stage.md) | Translate a document unit by unit with a numbers-and-identifiers check | proposed | P0 | M | DT-017, DT-023, DT-029, DT-045, DT-057, DT-058 | brief |
| [DT-040](DT-040-rest-api-for-jobs.md) | Expose the REST API for jobs with idempotency and problem details | proposed | P0 | M | DT-045 | brief |
| [DT-044](DT-044-progress-stream-with-replay.md) | Stream job progress with replay from the last event | proposed | P1 | M | DT-040, DT-005 | brief |
| [DT-041](DT-041-web-interface.md) | Build the web interface for upload or link, progress, specific errors and download | proposed | P0 | M | DT-004, DT-037, DT-040, DT-044, DT-046, DT-074 | brief |
| [DT-047](DT-047-walking-skeleton-kill-and-resume.md) | Prove the walking skeleton by killing the worker mid-job and resuming without paying twice | proposed | P0 | M | DT-024, DT-040, DT-074 | brief |
| [DT-073](DT-073-whole-stack-kill-and-replay.md) | Prove a whole-stack kill with stream replay and nothing left behind | proposed | P0 | S | DT-044, DT-047 | brief |

DT-043 is marked `brief` because the intake, the API and the MCP door all take an authenticated account; the brief itself does not ask for sign-in, and DECISIONS.md, "Accounts in the first version", says why it is here.

## EP-03 Formats

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-030](DT-030-pdf-engine-runner.md) | Run the PDF engine as a locked-down long-lived service | proposed | P0 | M | DT-001, DT-014 | brief |
| [DT-059](DT-059-pdf-runner-child-processes.md) | Run PDF engine jobs as recorded child processes with a deadline | proposed | P0 | M | DT-017, DT-030, DT-057 | brief |
| [DT-038](DT-038-pdf-translator-bridge.md) | Bridge the PDF engine's translator calls to our pipeline | proposed | P0 | M | DT-024, DT-059 | brief |
| [DT-039](DT-039-pdf-end-to-end.md) | Translate a PDF end to end with the improvement stage in the path | proposed | P0 | M | DT-036, DT-038, DT-045, DT-080 | brief |
| [DT-065](DT-065-pdf-recovery-and-large-documents.md) | Recover a PDF job after a kill and bound large documents | proposed | P0 | M | DT-039, DT-054 | brief |
| [DT-075](DT-075-pdf-through-the-browser.md) | Upload a PDF through the browser and download the translated PDF | proposed | P0 | S | DT-039, DT-041 | brief |
| [DT-031](DT-031-subtitles-srt-vtt.md) | Read and write SRT and VTT subtitles with timings kept | proposed | P1 | M | DT-036, DT-040 | brief |
| [DT-032](DT-032-youtube-link-intake.md) | Accept a YouTube link and turn its captions into a transcript document | proposed | P1 | M | DT-011, DT-036, DT-045, DT-057, DT-059 | project |
| [DT-033](DT-033-own-video-official-api.md) | Let a channel owner link their own video through the official API (deferred) | proposed | P3 | S | DT-032 | deferred |
| [DT-034](DT-034-speech-recognition.md) | Recognise speech for videos without captions (deferred) | proposed | P3 | S | DT-032 | deferred |
| [DT-035](DT-035-cloud-address-check.md) | Verify the YouTube link path from a cloud address (deferred) | proposed | P3 | S | DT-032 | deferred |

DT-031 is `brief` because the third product acceptance criterion (DT-072 A3) rests on it.

## EP-04 Model stage, glossary and chat

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-022](DT-022-model-gateway.md) | Put the model provider behind a gateway with cost accounting | proposed | P0 | M | DT-018, DT-021 | brief |
| [DT-068](DT-068-agents-sdk-through-gateway.md) | Run the Agents SDK through the gateway with a policy for unknown outcomes | proposed | P0 | M | DT-019, DT-022, DT-057 | brief |
| [DT-080](DT-080-improvement-agent.md) | Improve the machine translation with an agent that calls tools | proposed | P0 | M | DT-024, DT-068 | brief |
| [DT-051](DT-051-document-text-as-data.md) | Treat document text as data in every model call | proposed | P1 | M | DT-080 | if time |
| [DT-026](DT-026-user-glossary.md) | Enforce a user glossary before and after the engine | proposed | P1 | M | DT-024, DT-038, DT-040, DT-042 | project |
| [DT-081](DT-081-chat-backend.md) | Add a chat that edits a finished translation through tools | proposed | P2 | M | DT-040, DT-080 | project |
| [DT-082](DT-082-chat-panel.md) | Add the chat panel to the web interface | proposed | P2 | S | DT-041, DT-081 | project |
| [DT-025](DT-025-hosted-fallback-engine.md) | Add a hosted fallback translation engine behind the same adapter (deferred) | proposed | P3 | S | DT-028 | deferred |

DT-051 is `if time` because the closed tool list and the numbers-and-identifiers check of DT-080 already bound what a hostile document can do; it is the first `if time` ticket to keep, since the brief lists input sanitization.

## EP-05 MCP door

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-049](DT-049-personal-access-tokens.md) | Issue personal access tokens for the MCP door | proposed | P0 | M | DT-040, DT-043 | brief |
| [DT-042](DT-042-mcp-server.md) | Ship the MCP server on the same core as the REST API | proposed | P0 | M | DT-019, DT-040, DT-045, DT-049 | brief |
| [DT-066](DT-066-mcp-recipe-and-live-run.md) | Document the MCP recipe and prove it from a current editor client | proposed | P0 | M | DT-042 | brief |
| [DT-048](DT-048-history-tokens-glossary-screens.md) | Add history, tokens and glossary screens to the web interface | proposed | P2 | M | DT-026, DT-041, DT-049 | if time |

DT-048 is `if time` because every action on its screens is available through the API, and DT-066 A2 creates a token with one command.

## EP-06 Safety

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-055](DT-055-http-edge-limits.md) | Stop oversized, endless and slow uploads at the HTTP edge | proposed | P0 | M | DT-005, DT-040, DT-057 | brief |
| [DT-050](DT-050-upload-quarantine.md) | Hold every upload in quarantine until it is inspected | proposed | P0 | M | DT-045, DT-057 | brief |
| [DT-067](DT-067-upload-recovery-and-audit.md) | Recover uploads after a kill and keep the audit trail readable | proposed | P0 | M | DT-050, DT-057 | brief |
| [DT-054](DT-054-file-checks-in-sandbox.md) | Check PDFs and text files in a sandbox before they are released | proposed | P0 | M | DT-013, DT-050, DT-057, DT-059 | brief |
| [DT-052](DT-052-malware-scanner.md) | Scan uploads for known malware with a closed set of outcomes | proposed | P1 | M | DT-013, DT-050, DT-057 | project |
| [DT-053](DT-053-account-block-and-admin-lift.md) | Block an account on a confirmed malicious upload and let an administrator lift it | proposed | P1 | M | DT-049, DT-052, DT-067 | project |

## EP-07 Evidence

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-060](DT-060-golden-dataset-quality.md) | Measure translation quality on a golden dataset | proposed | P0 | M | DT-019, DT-080 | brief |
| [DT-061](DT-061-load-test.md) | Measure latency and capacity with an open-model load test | proposed | P0 | M | DT-013, DT-040, DT-065 | brief |
| [DT-064](DT-064-cost-report.md) | Report cost per document and what dominates it from the ledger | proposed | P0 | S | DT-022, DT-024 | brief |
| [DT-063](DT-063-observability-and-runbook.md) | Make the service answerable at 3am | proposed | P1 | M | DT-022, DT-028, DT-037, DT-040, DT-043, DT-057, DT-059 | brief |
| [DT-072](DT-072-product-acceptance-suite.md) | State three product acceptance criteria of our own and prove each with one command | proposed | P0 | S | DT-031, DT-039, DT-047, DT-065 | brief |
| [DT-062](DT-062-file-attack-suite.md) | Run the file attack suite through both doors | proposed | P1 | M | DT-032, DT-042, DT-052, DT-053, DT-054, DT-055, DT-056, DT-059 | brief |

DT-062 is marked `brief` because its A2 is the strongest proof of the layering the brief weighs: the same corpus gives the same verdict through both doors. The brief can be passed without it, on the tests of DT-045 A1 and DT-042 A2, which is why it sits in the second list of the cut line.

## EP-08 Delivery

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-071](DT-071-prompts-and-decisions.md) | Complete PROMPTS.md and DECISIONS.md with measured numbers and stated cuts | proposed | P0 | M | DT-007, DT-047, DT-060, DT-061, DT-064 | brief |
| [DT-070](DT-070-readme.md) | Write the README so a reviewer can run, verify and question the service from it alone | proposed | P0 | M | see the ticket | brief |
| [DT-098](DT-098-brief-test-procedure-on-fresh-clone.md) | Run the brief's test procedure on a fresh clone | proposed | P0 | M | every ticket of the first list of the cut line; see the ticket | brief |
| [DT-099](DT-099-final-compliance-audit.md) | Audit the finished repository against the assessment and publish it | proposed | P0 | M | DT-098 | brief |

## Order of work

The longest chain in the dependency graph has 14 tickets: DT-001, DT-020, DT-018, DT-021, DT-045, DT-024, DT-038, DT-039, DT-065, DT-061, DT-071, DT-070, DT-098, DT-099. A second chain of the same length runs through DT-029 in place of DT-045, since the memo now needs the queue package for its fenced store. The kill-the-worker proof, DT-047, is reachable after six of them (wave 7), the whole-stack proof DT-073 in wave 8, a PDF through the browser (DT-075) and the MCP recipe (DT-066) in wave 9.

A wave is the earliest position a ticket can take. Tickets in one wave do not depend on each other and own disjoint paths.

| Wave | Tickets |
| --- | --- |
| 1 | DT-001, DT-002 |
| 2 | DT-003, DT-005, DT-006, DT-007, DT-009, DT-011, DT-012, DT-013, DT-014, DT-015, DT-016, DT-019, DT-020, DT-037, DT-046 |
| 3 | DT-004, DT-008, DT-017, DT-018, DT-027, DT-028, DT-030, DT-043, DT-056 |
| 4 | DT-021, DT-023, DT-036, DT-058, DT-069, DT-074 |
| 5 | DT-022, DT-029, DT-045, DT-057 |
| 6 | DT-024, DT-040, DT-050, DT-059, DT-068 |
| 7 | DT-031, DT-032, DT-038, DT-044, DT-047, DT-049, DT-052, DT-054, DT-055, DT-064, DT-067, DT-080 |
| 8 | DT-039, DT-041, DT-042, DT-051, DT-053, DT-060, DT-063, DT-073, DT-081 |
| 9 | DT-026, DT-062, DT-065, DT-066, DT-075, DT-082 |
| 10 | DT-048, DT-061, DT-072 |
| 11 | DT-071 |
| 12 | DT-070 |
| 13 | DT-098 |
| 14 | DT-099 |

## Proposed cut line

The deadline does not hold 75 tickets. Three lists, with what each cut costs against the brief. The first list is computed by a script from the files: it starts from the ticket that owns each row of the requirement table below, adds DT-067, DT-098 and DT-099, and follows `depends_on` until nothing new is added. It is closed: no ticket in it depends on a ticket outside it. A ticket that is cut is listed in DECISIONS.md by DT-071 A2, and the four tickets that describe or exercise it take the cut form their Context states.

First list, 60 tickets. "Brief" names the rows of the requirement table the ticket owns. "Needed by" names one ticket of this list that depends on it; such a ticket is here because of how this project chose to meet the brief, and the brief's wording alone does not ask for it.

| Ticket | Why it is in the first list |
| --- | --- |
| DT-001 | Brief: HR-7, HT-1 |
| DT-002 | Needed by DT-005 |
| DT-004 | Needed by DT-041 |
| DT-005 | Brief: HR-1 |
| DT-007 | Needed by DT-008 |
| DT-008 | Brief: EV-2f, BS-3 |
| DT-012 | Needed by DT-023 |
| DT-013 | Needed by DT-054 |
| DT-014 | Needed by DT-030 |
| DT-015 | Needed by DT-028 |
| DT-016 | Needed by DT-017 |
| DT-017 | Needed by DT-024 |
| DT-018 | Brief: EV-2d |
| DT-019 | Needed by DT-042 |
| DT-020 | Brief: EV-2a |
| DT-021 | Needed by DT-045 |
| DT-022 | Brief: HR-2, EV-2e4, EV-2e5 |
| DT-023 | Brief: Q-1 |
| DT-024 | Brief: EV-2e6 |
| DT-027 | Needed by DT-023 |
| DT-028 | Needed by DT-029 |
| DT-029 | Needed by DT-024 |
| DT-030 | Needed by DT-059 |
| DT-031 | Needed by DT-072 |
| DT-036 | Brief: HR-5, BS-1, Q-5 |
| DT-037 | Needed by DT-041 |
| DT-038 | Needed by DT-039 |
| DT-039 | Brief: MVP-2, MVP-3 |
| DT-040 | Brief: EV-5c |
| DT-041 | Brief: HR-6 |
| DT-042 | Brief: HR-4, IM-3, Q-4 |
| DT-043 | Needed by DT-045 |
| DT-044 | Brief: EV-5b |
| DT-045 | Brief: EV-2b, IM-1 |
| DT-046 | Brief: EV-5a |
| DT-047 | Needed by DT-072 |
| DT-049 | Needed by DT-042 |
| DT-050 | Needed by DT-054 |
| DT-054 | Brief: EV-2e1, EV-2e2, IM-5, Q-6 |
| DT-055 | Brief: HT-6 |
| DT-057 | Brief: IM-2 |
| DT-058 | Needed by DT-024 |
| DT-059 | Needed by DT-038 |
| DT-060 | Brief: EV-3c |
| DT-061 | Brief: EV-2c, IM-4, Q-2 |
| DT-063 | Brief: EV-2g |
| DT-064 | Brief: KEY-1, Q-7 |
| DT-065 | Brief: EV-2e3 |
| DT-066 | Brief: HT-4, BS-2 |
| DT-067 | Brief: MVP-4, since DT-050 is in this list: an upload left open by a kill must not hang forever |
| DT-068 | Needed by DT-080 |
| DT-070 | Brief: HR-8, EV-3a, HT-7 |
| DT-071 | Brief: HR-9, HR-10, EV-3d, EV-4, BS-4 |
| DT-072 | Brief: EV-3b |
| DT-073 | Brief: MVP-4, HT-5 |
| DT-074 | Needed by DT-041 |
| DT-075 | Brief: MVP-1, HT-3 |
| DT-080 | Brief: HR-3, Q-3 |
| DT-098 | Brief: How We Test, every step |
| DT-099 | Brief: Before Submitting |

Second list, 11 tickets: ship if the first list is green by the end of day one, in this order, with the loss if cut:

| Ticket | What is lost against the brief if it is cut |
| --- | --- |
| DT-051 | Input sanitization for model calls rests on the closed tool list and the check alone |
| DT-056, DT-062 | No proof that both doors give the same verdict for the same hostile file; each safety ticket keeps its own tests |
| DT-052, DT-053 | No malware scan and no account block; the project's own rule on malicious uploads is unmet, the README says so in the cut form of DT-070, and the procedure of DT-098 submits no antivirus test file |
| DT-032, DT-011 | No YouTube link as a source; the audience named in the README uploads a subtitle or Markdown file |
| DT-026 | No glossary; a brief "idea", not a requirement |
| DT-009 | Records 0003, 0005 and 0014 are missing from the decision list; the choices stand on runs that are not written up |
| DT-006 | No dated proof that pins are current |
| DT-003 | The README shows the architecture as text and one diagram |

Third list, cut first (8 tickets): DT-081 and DT-082 (chat: outside the brief; the model stage required by the brief is DT-080), DT-048 (screens whose actions exist in the API), DT-069 (prototype of those screens), and the four deferred tickets DT-025, DT-033, DT-034, DT-035, which are already unscheduled.

## Kill and restart, traced

For each moment a `docker compose kill` can land, the acceptance line that owns the outcome.

| Situation at the kill | Outcome | Owning lines |
| --- | --- | --- |
| Upload being received, API killed | Nothing at the final storage key; the row with its lease exists before any byte; the reaper in the API process closes the row once the lease has lapsed and deletes the partial file, with no worker restart needed, and leaves alone an upload that still sends bytes, however many leases it lasts | DT-017 A6, DT-050 A1, DT-067 A1, A7 |
| `prepare` queued | The job row and its item were committed together and are still there | DT-045 A6, DT-021 A2 |
| `prepare` running | The item is delivered again and leaves one set of units and one item per unit; detection is a ledger call and is not made twice | DT-024 A1, A6 |
| `unit` item queued | Still queued; nothing to recover | DT-021 A2 |
| Unit in the middle of an engine call | The reserved attempt is abandoned; the unit, delivered again, takes its own claim at once, is sent as a new attempt and settles once; settled units are not sent again | DT-024 A3, DT-018 A5, DT-029 A6; on the stack DT-047 A2 |
| Two units with the same text | One engine call and one ledger pair; the other unit records `memo` or `shared_call` and writes no ledger row | DT-024 A2, DT-029 A5 |
| Unit in the middle of a model call | The attempt is outcome unknown at re-delivery; the policy runs once and its retry counts against the cap; every request carries the attempt's idempotency key | DT-068 A3, A4 |
| Agent or chat between turns | Stored turns are replayed, only the first missing turn is requested | DT-080 A7, DT-081 A7 |
| Call answered, write not committed | The `settled` row, the memo entry, the result and the completion are one fenced write and commit or roll back together; after a rollback the attempt has `reserved` only and the stage policy applies | DT-021 A2, DT-029 A4, DT-024 A2 |
| Last unit done, `finalize` not enqueued | Cannot be observed: `finalize` is enqueued in the completing transaction | DT-021 A4 |
| `finalize` queued or running | Delivered again; one output; the state change and its terminal event are one transaction, so the stream closes for every format | DT-024 A7, DT-039 A6, DT-020 A3, DT-044 A4 |
| `pdf-run` with its child | The run row with its token and its attempt was committed before the spawn request, so no child is unrecorded; when only the worker dies the child lives on, and it is ended by its token as soon as its attempt is no longer the active one, at worker start, periodically and before the new spawn, even while the new delivery is alive; a bridge call from the old child is refused by its token; the run starts again from the first page, and strings already settled or memoized and turns already stored are not requested again | DT-059 A1, A3, A7, DT-039 A8, DT-038 A4, DT-065 A1 |
| Repeated string in a PDF, requested concurrently | One block, one engine call, one agent run, one set of ledger pairs and the same answer for every request; the occurrence count does not grow when the run starts again | DT-038 A1, A7 |
| Model provider stalls during a PDF bridge call | The agent run ends at the improvement budget, its call in flight is settled as aborted with an unknown cost, the bridge answers with the checked machine translation before the engine's translator timeout, and the block is listed as not improved | DT-038 A6, DT-022 A7, DT-057 A6 |
| Inspection in the sandbox | The `inspect-upload` item is delivered again; the sandbox child is ended by its token under the same live-holder condition; the upload stays unreleased | DT-050 A8, DT-054 A5, DT-067 A7 |
| Scanner call | No verdict means no release; the item is delivered again and the file is scanned again | DT-052 A2, DT-050 A3 |
| Verdict known, rejection not finished | The verdict is committed before any delete; re-delivery completes the rejection and the account action once; an item that ended dead is closed by the reaper | DT-050 A5, DT-067 A2, A6, DT-053 A1 |
| Transcript fetch child | Recorded and ended by the same rule as a PDF run | DT-032 A2 |
| Memo claim in flight | The same item delivered again takes the claim at once; another waiter becomes the caller when the lease lapses; a late store under the lapsed claim is refused, and a late release leaves the new holder's claim | DT-029 A6 |
| Client on the event stream, API killed | Reconnect with the last event id replays from the database with no gap and ends with the terminal event | DT-044 A2, A3, A4, DT-073 A2 |
| Worker paused, item taken by another | The stale worker's ledger events, turns, bridged blocks, memo entries, unit results, job events, upload verdicts, transcripts, run row changes and completion are refused with `stale_attempt`, between turns, between bridged strings and before completion, whether the other worker has completed or is still running. Outside the fence, each under its own guard: a memo claim or release (it cannot remove a newer claim), a run row closed by a reaper (conditional on token and attempt), and an output object (written under the stale attempt's own key, which no row names) | DT-021 A5, DT-057 A2, A8, DT-068 A6, DT-080 A7, DT-038 A8, DT-029 A6, DT-024 A7, DT-059 A3 |
| Long handler still alive | Its item is not delivered a second time; every deadline relation is checked at start on the shipped table | DT-057 A3, A6, DT-065 A2 |
| Kill late in a 200-page PDF | The run restarts from the first page and pays the layout time again; the job deadline holds one restart at any moment, proved by a kill at 75 percent, and the measured total is in the README | DT-065 A5, DT-070 A5 |
| Repeated kills during one job | Kills, expiries and stops consume no failure attempt; a delivery cap ends an item that never completes | DT-057 A4, A5, DT-047 A3, DT-065 A3 |
| Graceful stop | The item in hand is finished or released inside the grace period | DT-057 A7, DT-047 A4 |
| After any restart | No child process of an earlier run, no run row left `requested` or `running`, empty work directories, and no open upload row once the lease has lapsed | DT-047 A6, DT-073 A3, DT-059 A7 |

## Requirement to ticket

Every requirement of the brief has one owning ticket with the acceptance items that prove it, and supporting tickets where another ticket carries part of the proof. Two are met with a stated trade-off, and DT-071 A3 writes each into DECISIONS.md under its own heading: "translates the content using an LLM" (a machine translation engine translates and the model improves the result, on the PDF path too) and the `openai-agents` package (the JavaScript Agents SDK is used). One is answered only in part: the brief's question about making the service fast "before and after" has a measured comparison in DT-061 A2 and a count of engine calls saved in DT-047 A1, and no timing of the memo's benefit.

| Ref | Requirement of the brief | Owner | Supported by |
| --- | --- | --- | --- |
| MVP-1 | A web interface that accepts PDF uploads | DT-075 A1 | DT-041 A7, DT-040 A1, DT-054 A1 |
| MVP-2 | Translates the content using an LLM | DT-039 A5 | DT-080 A1, A2, DT-024 A2, DT-071 A3 |
| MVP-3 | Outputs a translated PDF | DT-039 A2, A3 | DT-059 A4 |
| MVP-4 | Containers killed and restarted mid-translation: nothing hangs forever, nothing silently lost or corrupted | DT-073 A1 | DT-047 A1, A2, A3, DT-057 A1, A2, DT-065 A1, DT-067 A1, A7, DT-098 A4 |
| HR-1 | Backend: your choice of language and framework | DT-005 A1, A3 | DT-001 A2 |
| HR-2 | Real OpenAI API behind an interface; tests must not call it | DT-022 A1 | DT-008 A2, DT-068 A5 |
| HR-3 | At least one stage uses the OpenAI Agents SDK with tool calling where an agent earns its place; the README explains why there | DT-080 A2 | DT-068 A1, A2, DT-019 A2, A3, DT-070 A2 |
| HR-4 | MCP server exposing the translator; the README gives the exact config and a three-step verification recipe | DT-042 A1 | DT-066 A1, A3, DT-070 A3 |
| HR-5 | At least two input formats; the second proves the first one's design was extensible | DT-036 A1, A2, A3, A4 | DT-039 A1, DT-031 A1 |
| HR-6 | Frontend: your choice | DT-041 A7 | DT-037 A1 |
| HR-7 | Git repo with `docker compose up --build` that works anywhere | DT-001 A2, A3 | DT-001 A7, DT-006 A4, DT-008 A3, DT-098 A1 |
| HR-8 | README.md: architecture, the decisions behind it, and a testing guide | DT-070 A2, A4 | DT-002 A1, DT-003 A3 |
| HR-9 | PROMPTS.md: how AI was used to build this, including what was rejected | DT-071 A6 | DT-007 A5, A6, DT-099 A4 |
| HR-10 | DECISIONS.md: cuts and why, trade-offs, measured cost per document and p95 latency, three more weeks | DT-071 A1, A2, A3, A5 | DT-064 A1, DT-061 A5 |
| KEY-1 | Know what the service costs per document; manage development cost | DT-064 A1, A2 | DT-018 A7, DT-060 A3 |
| EV-2a | Data model and API design: the core objects and what a client can do with them | DT-020 A1, A2, A3 | DT-040 A1, A4, A7 |
| EV-2b | Layering: the web app and the MCP server are two front doors onto one core | DT-045 A1 | DT-040 A6, DT-042 A2, DT-062 A2 |
| EV-2c | Concurrency: two users and one 200-page document arriving at the same time | DT-061 A2 | DT-065 A5 |
| EV-2d | Idempotency and retries: a retried unit of work must not double-bill or corrupt output | DT-018 A1, A5, A6 | DT-021 A2, A5, DT-057 A2, A8, DT-024 A2, A3, DT-045 A4, DT-068 A3, A4, A6, DT-029 A5, A6 |
| EV-2e1 | Failure handling: corrupt PDF | DT-054 A1 | DT-059 A4 |
| EV-2e2 | Failure handling: scanned PDF | DT-054 A3 | none |
| EV-2e3 | Failure handling: 400-page PDF | DT-065 A6 | DT-054 A2 |
| EV-2e4 | Failure handling: provider 500 | DT-022 A2 | DT-028 A4, DT-024 A3 |
| EV-2e5 | Failure handling: provider timeout | DT-022 A2, A5 | DT-057 A6 |
| EV-2e6 | Failure handling: a language pair the model handles badly | DT-024 A8 | DT-060 A8, DT-045 A3, DT-041 A4 |
| EV-2f | Tests that would catch a regression someone else introduces next month | DT-008 A1 | the mutation lines of every ticket, DT-047 A5 |
| EV-2g | Observability: what you look at at 3am, and it is in the repo | DT-063 A3, A4, A5 | DT-037 A1 |
| EV-3a | Decide who this is for and say so in the README | DT-070 A2 | none |
| EV-3b | Write your own three acceptance criteria and meet them | DT-072 A1, A2, A3 | DT-070 A6 |
| EV-3c | Pick one measure of translation quality, measure it, report the number | DT-060 A1, A6 | DT-071 A1 |
| EV-3d | What you chose not to build, and why | DT-071 A2 | none |
| EV-4 | PROMPTS.md: delegated, written yourself, at least three rejected or corrected cases, an honest failed approach | DT-071 A6 | DT-099 A4 |
| EV-5a | Branded for Stark | DT-046 A1, A3, A5 | DT-041 A6, DT-098 A8 |
| EV-5b | Intuitive, with clear feedback while a translation is in flight | DT-044 A1, A2 | DT-041 A2, DT-004 A3 |
| EV-5c | Graceful, specific error handling | DT-040 A3 | DT-041 A3, DT-004 A4 |
| HT-1 | Clone the repo fresh; `docker compose up --build` | DT-001 A2 | DT-098 A1 |
| HT-3 | Upload a PDF, get a translated PDF back | DT-075 A1 | DT-098 A2 |
| HT-4 | Configure the MCP server from the README alone and translate a document without the web UI | DT-066 A5 | DT-066 A3, DT-098 A3 |
| HT-5 | Restart the stack mid-translation and watch what happens | DT-073 A1 | DT-065 A1, DT-098 A4 |
| HT-6 | Edge cases: corrupt file, huge file, unsupported type | DT-055 A1 | DT-054 A1, A6, DT-036 A8, DT-062 A2, DT-098 A5 |
| HT-7 | Go through the features described in the README | DT-070 A7 | DT-098 A6 |
| BS-1 | Second format works | DT-036 A3, A4 | DT-041 A7 |
| BS-2 | MCP server connects from a clean Claude Code or Cursor install using only the README; a document is translated end to end through MCP alone | DT-066 A5, A6 | DT-098 A3 |
| BS-3 | Test suite passes; no secrets committed; `.env.example` provided | DT-008 A1 | DT-001 A1, DT-007 A1, DT-098 A7 |
| BS-4 | README includes a testing guide; PROMPTS.md and DECISIONS.md are complete and honest | DT-071 A7, A8 | DT-070 A4 |
| IM-1 | A core that both front doors sit on without duplication | DT-045 A1, A8 | DT-042 A2 |
| IM-2 | Failure handling that survives attempts to break it | DT-057 A1, A2, A3, A4, A5 | DT-067 A1, A2, A3, DT-062 A5 |
| IM-3 | MCP tools designed for how someone would use them from an editor | DT-042 A1, A7 | DT-019 A5 |
| IM-4 | Performance thinking backed by measured numbers | DT-061 A1, A2, A5 | none |
| IM-5 | Security: file validation, input sanitization, resource limits | DT-054 A1, A4, A5, A6 | DT-055 A1, A2, A5, DT-050 A3, A4, DT-028 A8, DT-051 A3 |
| Q-1 | A document that does not fit one context window, coherent across the seams | DT-023 A1, A2 | DT-012 A3, A6, DT-080 A4 |
| Q-2 | Making it fast, before and after | DT-061 A2 | DT-047 A1 |
| Q-3 | Where an agent earns its place over an expensive `if` | DT-080 A1 | DT-070 A2 |
| Q-4 | The MCP tool surface | DT-042 A1 | DT-019 A5 |
| Q-5 | Add a new file format in 10 minutes; the second format is the evidence | DT-036 A1 | DT-031 A1 |
| Q-6 | An unsupported, corrupt or enormous file | DT-054 A1 | DT-036 A8, DT-045 A5, DT-055 A1, DT-065 A6 |
| Q-7 | What one translated document costs and what dominates that cost | DT-064 A1 | DT-071 A1 |
