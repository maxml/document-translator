# Backlog index

Every ticket has a file. There are 107 tickets in ten epics: 83 are scheduled before the deadline of 2026-12-12, 15 are written down and not scheduled (marked "deferred"), one is dropped, and eight (EP-09) come from the review of the first five pull requests. The format of a ticket is described in [README.md](README.md).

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

The paths in the tickets (`apps/api`, `apps/worker`, `apps/web`, `apps/admin`, `packages/*`) assume the layout of the workspace as DT-001 leaves it; if that layout differs, the paths in `owns` are corrected in one pass before any other ticket starts. The repository holds no reference to where the workspace began: no dependency, remote, path or generator names it (DT-001 A8). A document may mention the workspace this project began from, or other work of the author, at the level the first fragments of PROMPTS.md and DECISIONS.md carry. A finding of the final audit is a private project or tool given by name (the names are an input file of the audit and are printed nowhere in the repository) or operational detail beyond that level; the AI models used and how work was routed between them are what the brief asks PROMPTS.md for and are never a finding (DT-099 A6). The workspace was generated with its queue option off, so the stack has no Redis and no BullMQ, and it arrives at Prisma 7.x, NestJS 12, Next.js 16 and TypeScript 6.0.x; DT-001 A4 checks both before anything else is built.

The documented start has two commands, `cp .env.example .env` and `docker compose up --build`, and the second alone starts a fresh clone as well: each compose fragment loads `.env.example` first and `.env` after it when present. `.env.example` carries the database users and passwords as values marked for local development only, and no compose file holds a password or a default for one. With the provider key left empty the stack starts and a translation completes without the improvement stage, which reports the missing key (DT-001 A1, A2, DT-080 A5).

Everything in the repository is written in English: code, comments, interface text, messages, documents and tickets. Text in another language appears only as sample content, and one rule says where: under a path listed in a fragment `docs/sample-paths/DT-NNN.json`, which the ticket that commits the text adds for its own files. A check fails on a letter outside the Latin script anywhere else (DT-001 A8). There is no second convention: no directory name is exempt, the output of a run that holds Ukrainian text is listed like any sample, and a decision record describes such text and points to the output file without quoting it.

The research behind the decisions is in the repository: each report with its sources under `docs/research/`, each run under `tools/probes/` with a rerun command, the review rounds that exist when DT-002 lands under `docs/review/`, with their machine paths made relative and their quotes in another language translated, and one generated list of them (DT-002 A4). A review written later is no repository file. All of that material enters through one gate that DT-002 owns: no path of the author's machine, no private name, no `node_modules` or other generated output. The paths and names are the deny list, a file outside the repository named by `ENTRY_DENY_LIST`, with one term per line that is matched as a literal substring in any letter case (blank lines and lines starting with `#` are ignored), supplied before DT-002 starts, in the first wave, and never committed; a path inside a container is no finding. The gate does not run without the list and is no CI job. Each ticket that brings material in runs it on its files and commits the output in its decision fragment, and the final audit runs it over the tree and over the full history of every ref on a full clone (DT-099 A5).

Every ticket writes its decision fragment `docs/decisions/DT-NNN.md`, `section: none` and one line when it has nothing to record, because the checks that wait for a ticket read that file as the sign that it has landed (README of this backlog).

The stack the tickets name: NestJS on the Fastify adapter with `@fastify/multipart`, Prisma, PostgreSQL, pg-boss joined through its Prisma adapter, Jest for the API, the worker and the packages, Next.js, and TypeScript 6.0.x. The web application keeps the test runner the generated workspace gives it; its name is written into `AGENTS.md` by DT-001 and added here once the workspace exists, and until then tickets name a web test by its file and test name and run it with `pnpm nx test web`. Every dependency is at its latest stable release, and a pin behind the registry carries a written reason, a date and the condition that ends it (DT-006 A5); the TypeScript pin is one.

One ticket owns one package or one folder, with one stated exception, the takeover (README of this backlog): a ticket that sets up a tree owns what it creates until a ticket that depends on it names a narrower path in its `owns`. Two tickets that do not depend on each other never own the same path. The takeovers below are every pair of tickets whose `owns` overlap, computed from the front matter; in each pair one ticket depends on the other.

| Path | Created by | Taken over by |
| --- | --- | --- |
| `README.md` | DT-001 | DT-070 |
| `AGENTS.md` | DT-001 | DT-094, which adds the routing to the documents it creates |
| `.env.example` | DT-001 (the database entries with local development values) | DT-007, whose generator writes the file from then on |
| `vendor/pdf-engine` | DT-001, which registers the submodule | DT-030, which moves only the pinned commit |
| `tools/archify` | DT-001, which registers the submodule | DT-003, which moves only the pinned commit |
| `packages/config/src/slices/deadlines.ts` with `packages/config/src/deadlines/table.spec.ts`, and `packages/config/src/slices/pdf.ts` | DT-095, DT-030 | DT-061, which writes its measured values in |
| `apps/api/src/<feature>/**`, `apps/worker/src/<name>/**`, `apps/api/openapi.json` | DT-001 | the ticket whose `owns` names the directory or the file |
| `apps/worker/src/main.ts`, `apps/api/src/main.ts` | DT-001 | DT-021 for the worker, DT-055 for the API |
| `apps/web/**` | DT-001 | DT-076 for the Storybook configuration and sample stories it removes, then DT-041 for the tree, and from DT-041 each interface ticket for its own feature directories and tests (DT-048, DT-075, DT-079, DT-082, DT-097, and the deferred DT-084 and DT-085) |
| `apps/admin/**` | DT-001 | DT-077, and from DT-077 the deferred sections DT-087 to DT-092 |
| `compose/<service>.yml` | DT-001 | the ticket of the service: DT-017 (volumes), DT-020 (migrate, which DT-001 ships as a placeholder one-shot service the API and the worker already wait for), DT-028, DT-030, DT-032, DT-050 (quarantine volumes), DT-052, DT-054, DT-057 (worker), DT-074 (the stand-in override), DT-076 (storybook), DT-077 (admin), and the deferred DT-034 |
| `packages/config/src/slices/<name>.ts`, `packages/config/src/deadlines/**` | DT-001 | the ticket of the slice; DT-095 for the deadlines |
| `packages/shared-types/src/errors/<domain>.*`, `packages/shared-types/src/source.ts`, `request.ts` | DT-001 | the ticket of the domain; DT-045 for the two request files |
| `packages/logger/**`, `packages/telemetry/**` | DT-001 | DT-063 |
| `packages/auth/**` | DT-001 | DT-043, and from DT-043: DT-049 (`src/tokens`), DT-053 (`src/block`) |
| `packages/db/prisma/schema/<domain>.prisma`, `packages/db/prisma/migrations/*_<domain>/**` | DT-020 | the ticket of the domain |
| `tools/gen/barrels.config.<area>.json` | DT-007 | the ticket of the area |
| `docs/design/screens.json`, `docs/design/prototype/{history,tokens,glossary,chat,admin}/**`, `docs/design/prototype/remaining-*` | DT-004 | DT-069 |
| `packages/queue/src/liveness/**` | DT-021 | DT-057 |
| `packages/llm/src/agents-provider/**`, `packages/llm/src/outcome-unknown/**` | DT-022 | DT-068 |
| `packages/pdf/src/{bridge,runner}/**`, `services/pdf-engine/{bridge,supervisor}/**` | DT-030 | DT-038 (bridge), DT-059 (runner, supervisor) |
| `packages/formats/src/adapters/<id>/**` | DT-036 | DT-031 (subtitles), DT-039 (pdf), DT-032 (the transcript profile of the Markdown adapter) |
| `packages/intake/src/{release,renditions,sources,request-fields}/…` | DT-045 | DT-050 (release), DT-031 (the two subtitle renditions), DT-032 (the `youtube` source), DT-096 (the glossary field) |
| `apps/api/src/uploads/**` | DT-040 | DT-055 |
| `apps/worker/src/pdf/{recovery,progress}/**` | DT-039 | DT-065 |
| `packages/ui/**` | DT-046 | DT-076 (`.storybook`, `Dockerfile`, `src/document`, `src/screens/README.md`), DT-041 (`src/screens/translator`) and from it the interface tickets for their screens, DT-077 (`src/screens/admin`) and from it the deferred sections, and the deferred DT-093 (`src/layout`) |
| `packages/quarantine/src/{recovery,audit}/**` | DT-050 | DT-067 |
| `packages/improve/src/{fence,output-checks}/**` | DT-080 | DT-051 |
| `packages/glossary/src/own/**`, `packages/glossary/src/field-values/own.ts` | DT-096 | DT-026, and the deferred DT-084 for `src/additions` and `src/copy` |
| `packages/transcripts/src/official-api/**`, `packages/plans/src/subscription/**`, `tools/ui/mobile/**` | DT-032, DT-078, DT-076 | the deferred DT-033, DT-086, DT-093 |

Files that several tickets would otherwise edit are generated and are never edited by hand: the lock file, `.env.example`, the barrels, the ADR index, the research index `docs/research/README.md`, `docs/design/messages.json`, `PROMPTS.md` and `DECISIONS.md`, which are assembled from per-ticket fragments, and `CONTRACTS.md`, `OVERVIEW.md` and `memory/techStack.md`, which DT-094 generates (`CONTRACTS.md` from one fragment per boundary, `docs/contracts/<boundary>.md`, owned by the ticket that builds the boundary). `docs/design/screens.cut.json` is a generated record too: only the command of DT-076 A3 writes it. A ticket that changes an input runs the generator and commits the output, whoever owns the generator. DT-007 sets the barrels up. They discover, by path convention: API modules and API start-up checks, worker handlers and worker start-up hooks, format adapters, upload inspectors, MCP tools, error catalogue files, intake extension points (source kinds, request fields, output renditions), post-engine steps, the values of the glossary field, web navigation entries, job page panels and fields of the new translation form, and the screens of the interface package. A ticket adds a directory that follows the convention and runs the generator.

A check joins CI in the ticket where the files it judges can comply. A check that also judges files of a later ticket reports them as pending until that ticket's decision fragment `docs/decisions/DT-NNN.md` exists, and fails from the commit that adds it; no check requires a ticket to edit a file it does not own. Five checks use the rule: the index links, the README sections and the contract entries (DT-094 A2, A4, A5), the element check over the two application trees (DT-076 A2), and the plan limit enforcers (DT-078 A2).

Every interface element and every screen lives in one package, `packages/ui`, which owns Storybook; Storybook runs as a compose service of its own. `apps/web` and `apps/admin` define no element, every state in the screen inventory has a story, and both rules are checks that run in CI (DT-076 A2, A3, A6). DT-076 is the one owner of the inventory check, and a screen that is cut leaves it only through the cut list that ticket owns. The static prototype is a donor of what a screen shows, and nothing imports from it. Screens are built for desktop width; a mobile layout is DT-093.

Limits are values of the account's plan, enforced at intake only and stored with the accepted job, so a later change of plan never touches a job already accepted (DT-078 A2, A3). The plan holds the number of translations in flight per account, 2 on the free plan, enforced inside the transaction that creates the job (DT-078 A7 for the function, DT-045 A6 at intake, and one case at each door where the door exists: DT-040 A1, DT-042 A1, DT-032 A4); uploads at once is a separate protective limit of the HTTP edge (DT-055 A4). A test that needs more jobs in flight than the free plan allows seeds its own plan with a stated limit and records it (DT-061 A1, DT-065 A5). No screen lists limits before the user hits one, except the Settings screen (DT-079).

A translation always runs with a glossary. A glossary line is `form` or `source = form`; the key is the source when given and the form otherwise, and the post-correction matches forms only (DT-096). The shipped seed is not empty and one committed sample ends with a replacement on the real engine (DT-096 A2, A6, repeated on the fresh clone by DT-098 A2). The order is correction, improvement, correction: an edit of the improvement stage passes through the glossary again before it is accepted, so the agent cannot undo a correction (DT-080 A3, DT-096 A8). A client reads the glossary of a job, its version and the replacements from a route of DT-096, and the result screen shows them (DT-041 A4). The system glossary ships in the first list; the account's own glossary (DT-026) and the screen with the choice (DT-097) follow in the decided order.

The two applications have separate sessions. A session carries an audience, `user` or `admin`, with a cookie name per audience, and a route accepts only the audience it declares, so a session of the user application is refused on administrator routes even for an administrator (DT-043 A8).

Every compose service declares a `healthcheck` and a `health.probe` label in its own fragment, written by the ticket that owns the fragment. The grammar of the label (an HTTP address, `check:<name>` or `one-shot`) is defined and checked from the first wave by DT-001 A6, and each owner passes that check in an acceptance line of its own ticket; a fragment with volumes and no service has nothing to label. DT-063 A8 builds the one list from the labels, and the administrator overview reads that list (DT-077 A4).

Each project document has one role (rules for agents, project brief, system patterns, technology list, architecture, contracts, decision records, runbook, index), and a check keeps the roles apart (DT-094).

Error codes live in one file per domain, each with a sibling file of user-facing messages from which the message table of the design is generated. Database schema lives in one Prisma schema file per domain, `packages/db/prisma/schema/<domain>.prisma`, and each change is a migration folder `packages/db/prisma/migrations/<timestamp>_<what>_<domain>/` owned by the ticket of the domain the name ends with; the folders are applied in name order by a one-shot compose service, and a pending folder that sorts before an applied one is refused (DT-020 A8). Triggers, grants and the queue's schema are plain SQL in those folders. Compose services live in one fragment per service, each with its own volumes. No application container mounts the Docker socket: the PDF engine, the parser sandbox and the scanner are long-lived services, and a run inside them is a child process whose record, with a random token, is committed before the process is started (DT-059 A1).

Five rules hold for every worker handler, and each sits on one object that the handler cannot go around.

- No write of a handler's result commits unless the handler still holds its queue item at the attempt it fetched. The rule is one function: handler code gets a writing transaction only from `fencedWrite`, so every row a handler writes, in whatever table, and completion take the handle it constructs (DT-021 A5, DT-018 A8). A few writes are deliberately outside it, each with a guard of its own: the memo claim and its release (lease, holder and claim id), run rows closed by a reaper (token and recorded attempt), upload rows in `receiving` (lease and conditional move), and the delivery and failure counts the runtime keeps. An output object is written under a key that contains the attempt and is visible only through a fenced row. DT-057 holds the list of those exceptions and no list of fenced tables, and its architecture check fails any other write of handler code outside the handle (DT-057 A8). No unique key is relied on to stop a stale worker.
- A child process belongs to the attempt that requested it. Its run row records that attempt, a run whose attempt is no longer the active one is ended by its token even while a newer delivery of the same item is alive (DT-059 A3), and the PDF bridge serves a call only for the token of the run of the active attempt (DT-038 A4, DT-039 A8).
- The kinds of queue item are a registry: a handler directory exports its kind and the worker barrel registers it (DT-021 A3). No ticket edits the queue package to add a kind.
- What happens to a call that was reserved and never settled is decided by the call's stage, declared where the call is made: engine stages resend, paid stages apply the outcome-unknown rule. A stage without a policy cannot reserve (DT-018 A2).
- Every deadline and lease lives in one module, owned by an early ticket everything can depend on (DT-095), and one start-up check validates all relations between them (DT-095 A2, called at start-up by DT-057 A6). The timeout of a fenced transaction is derived from the work inside it, no handler puts unbounded work into one transaction (`prepare` writes in bounded batches, DT-024 A1), and pool wait and transaction timeout errors are mapped where unique violations are, as retryable without a failure attempt (DT-020 A4, DT-057 A4). Every deadline is enforced as well as declared: a handler past its handler deadline is ended with `handler_deadline_exceeded` (DT-057 A3), and a job past the deadline stored on its row is failed by a reaper with `job_deadline_exceeded` (DT-057 A5). The handler deadline of `prepare` grows with the size of the document, and the load run compares the measured time with it (DT-095 A1, DT-061 A4). Packages take their deadline as an argument. The shipped values are a table in DT-095: base values with their source, and derived values computed from them, among them the PDF run, handler and job deadlines as functions of the page count and the improvement budget of a PDF bridge call, which is what the engine's translator timeout of 300 seconds leaves.

Every engine call and every model call has exactly one `reserved` and one `settled` event; a unit or block served from the memo or from another caller's in-flight call writes no ledger rows and records where its text came from (DT-024 A2, DT-029 A5).

Where a ticket says "per ADR NNNN", the property in the acceptance item is fixed and the technology that delivers it is chosen by a recorded run in that decision record. Settled and named in the tickets: Fastify under NestJS (ADR 0001), Prisma (ADR 0005), Jest (ADR 0014), and the use of the PDF engine (ADR 0023: one pass, a PDF is one unit of recovery, placeholders of the single shape `{vN}` with no extra protection, an internal network with no route out). Still open and written as "per ADR": the transcript tool pin (ADR 0018), the unit size values (ADR 0019), the file path from an editor (ADR 0008) and the queue's liveness mechanism (ADR 0004). Each of the three settled records keeps apart the questions its run asked with the result per question, what was not measured with this product's exposure to each difference, and the decision with the measured rows for and against the choice; a record that says or implies that the options are equivalent, or dismisses the differences as a whole, fails its check (DT-002 A2).

## EP-00 Foundation

The repository starts with one command, shared files are generated, the decisions are recorded with runs anyone can repeat, and every screen is drawn before it is built.

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-001](DT-001-bootstrap-repository.md) | Bootstrap the repository so one command starts the stack | proposed | P0 | M | none | brief |
| [DT-007](DT-007-generators-and-conventions.md) | Generate the shared files and discover modules by convention | proposed | P0 | M | DT-001 | brief |
| [DT-008](DT-008-ci-with-network-block.md) | Run the checks in CI with the network blocked | proposed | P0 | S | DT-007 | brief |
| [DT-002](DT-002-technology-adrs.md) | Set up the ADR framework and record the queue and ledger choices with reproducible runs | proposed | P0 | M | none | brief |
| [DT-009](DT-009-database-data-access-test-runner-adrs.md) | Record the database, data access and test runner choices with their runs | proposed | P0 | M | DT-001, DT-002 | project |
| [DT-016](DT-016-file-storage-adr.md) | Record the file storage choice with its run | proposed | P1 | S | DT-002 | brief |
| [DT-005](DT-005-application-adrs.md) | Record the HTTP adapter, progress delivery and session choices with their runs | proposed | P0 | M | DT-002 | brief |
| [DT-019](DT-019-agents-sdk-mcp-evaluation-adrs.md) | Record the Agents SDK, MCP and evaluation choices with their runs | proposed | P0 | M | DT-002 | brief |
| [DT-037](DT-037-web-monorepo-observability-adrs.md) | Record the web framework, monorepo and observability contract choices with their runs | proposed | P1 | M | DT-002 | brief |
| [DT-006](DT-006-version-freshness-check.md) | Check every pinned version against the registry on the day | proposed | P1 | M | DT-001 | project |
| [DT-003](DT-003-architecture-diagrams.md) | Add architecture diagrams rendered with archify | proposed | P2 | M | DT-001, DT-002 | if time |
| [DT-046](DT-046-brand-tokens.md) | Define the Stark design tokens and a typeface that covers Cyrillic | proposed | P1 | M | DT-001 | brief |
| [DT-004](DT-004-screen-prototype.md) | Build a clickable prototype of the core screens next to the design document | proposed | P0 | M | DT-007, DT-046 | brief |
| [DT-069](DT-069-prototype-remaining-screens.md) | Prototype the remaining screens and assign each to the ticket that builds it | proposed | P2 | M | DT-004 | if time |
| [DT-076](DT-076-interface-package-and-storybook-service.md) | Serve every interface element from one package with Storybook as its own service | proposed | P0 | M | DT-004, DT-008, DT-046, DT-094 | project |
| [DT-094](DT-094-project-documentation-skeleton.md) | Give every project document one role and check that the roles stay apart | proposed | P0 | M | DT-001, DT-002 | project |

DT-076 is marked `project` because the brief asks for no component library service; DT-041 depends on it, so it is in the first list of the cut line all the same. DT-094 is a requirement of this project and is in the first list: the README ticket and the final procedure depend on it. The record tickets marked `brief` are so because a `brief` ticket depends on the record they write. DT-003 is `if time` because the README can show the architecture as text and one Mermaid diagram. DT-069 is `if time` because it serves DT-048, DT-097 and DT-082.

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
| [DT-083](DT-083-market-investigation.md) | Investigate the market, the competitors and why the product would be of interest (deferred) | proposed | P3 | S | none | deferred |

DT-083 comes before every deferred section of the administrator application, each of which depends on it. DT-010 is dropped because the translator is a machine translation engine and the model provider is the real one behind an interface with a fake; what remained of its scope moved to DT-015, DT-022 and DT-064. DT-011 has the marking of DT-032, which consumes its record.

## EP-02 Walking skeleton

The thinnest path that is real end to end: a Markdown file goes in through the web door, is translated unit by unit, the worker is killed in the middle of a call, and the job finishes without sending a settled unit again. DT-047 is the proof and DT-073 repeats it for a whole-stack kill.

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-020](DT-020-core-data-model.md) | Create the core data model for jobs, documents, units and job events | proposed | P0 | M | DT-001 | brief |
| [DT-018](DT-018-ledger-and-budget-cap.md) | Add the append-only ledger with reservations and a per-document budget cap | proposed | P0 | M | DT-020 | brief |
| [DT-021](DT-021-durable-queue-and-worker.md) | Put work on a durable queue in the caller's transaction | proposed | P0 | M | DT-007, DT-018, DT-095 | brief |
| [DT-095](DT-095-deadlines-module.md) | Hold every deadline, lease and ceiling in one module that checks the relations between them | proposed | P0 | M | DT-001 | brief |
| [DT-057](DT-057-worker-runtime-kill-stale-stop.md) | Keep work safe across killed, stale and stopped workers | proposed | P0 | M | DT-021, DT-095 | brief |
| [DT-017](DT-017-file-store-on-volumes.md) | Store files behind one interface on named volumes | proposed | P1 | M | DT-001, DT-016 | brief |
| [DT-027](DT-027-internal-document-structure.md) | Define the one internal document structure every format converts into | proposed | P0 | M | DT-001, DT-020 | brief |
| [DT-036](DT-036-format-port-and-markdown-adapter.md) | Add the format port and the Markdown adapter as the second format | proposed | P0 | M | DT-027, DT-007 | brief |
| [DT-028](DT-028-translation-engine-container-and-adapter.md) | Run the translation engine as a pinned container behind an adapter | proposed | P0 | M | DT-001, DT-015, DT-094, DT-095 | brief |
| [DT-074](DT-074-engine-stand-in-container.md) | Provide an engine stand-in container for end-to-end runs | proposed | P0 | S | DT-028 | brief |
| [DT-029](DT-029-memoized-engine-requests.md) | Memoize engine requests so the same request is never sent twice | proposed | P0 | M | DT-018, DT-020, DT-021, DT-028 | brief |
| [DT-023](DT-023-translation-units.md) | Split a document into translation units with a hard size limit | proposed | P0 | S | DT-027, DT-012 | brief |
| [DT-058](DT-058-accepted-translation-check.md) | Accept a translation only when its numbers and identifiers survive | proposed | P0 | M | DT-027, DT-012 | brief |
| [DT-043](DT-043-accounts-role-and-blocked-at.md) | Carry accounts over with role and blocked-at | proposed | P0 | M | DT-020 | brief |
| [DT-045](DT-045-one-intake-function.md) | Put one intake function under both doors | proposed | P0 | M | DT-017, DT-021, DT-036, DT-043, DT-078, DT-094 | brief |
| [DT-078](DT-078-account-plan-and-limits.md) | Give every account a plan and read its limits from the plan | proposed | P0 | M | DT-043, DT-095 | brief |
| [DT-024](DT-024-translation-stage.md) | Translate a document unit by unit with a numbers-and-identifiers check | proposed | P0 | M | DT-017, DT-023, DT-029, DT-045, DT-057, DT-058 | brief |
| [DT-040](DT-040-rest-api-for-jobs.md) | Expose the REST API for jobs with idempotency and problem details | proposed | P0 | M | DT-045, DT-094 | brief |
| [DT-044](DT-044-progress-stream-with-replay.md) | Stream job progress with replay from the last event | proposed | P1 | M | DT-040, DT-005, DT-094 | brief |
| [DT-041](DT-041-web-interface.md) | Build the web interface for upload or link, progress, specific errors and download | proposed | P0 | M | DT-004, DT-037, DT-040, DT-044, DT-046, DT-074, DT-076, DT-080, DT-096 | brief |
| [DT-079](DT-079-settings-screen-and-upgrade-button.md) | Show the account's plan and limits on a Settings screen with an upgrade button | proposed | P1 | M | DT-041, DT-076, DT-078 | project |
| [DT-047](DT-047-walking-skeleton-kill-and-resume.md) | Prove the walking skeleton by killing the worker mid-job and resuming without paying twice | proposed | P0 | M | DT-024, DT-040, DT-074 | brief |
| [DT-073](DT-073-whole-stack-kill-and-replay.md) | Prove a whole-stack kill with stream replay and nothing left behind | proposed | P0 | S | DT-044, DT-047 | brief |
| [DT-085](DT-085-purchase-page.md) | Lead the upgrade button to a page where a user can buy more (deferred) | proposed | P3 | S | DT-079 | deferred |
| [DT-086](DT-086-monthly-subscription.md) | Offer a monthly subscription for gated capabilities (deferred) | proposed | P3 | S | DT-078, DT-085 | deferred |
| [DT-093](DT-093-mobile-layout.md) | Make a mobile layout available (deferred) | proposed | P3 | S | DT-041, DT-076 | deferred |

DT-095 is marked `brief` because the queue, the engine adapters and the worker runtime take every deadline from it. DT-078 is marked `brief` because the intake (DT-045) reads every size and page limit through it; the brief asks for limits on uploads and does not ask that they come from a plan. DT-043 is marked `brief` because the intake, the API and the MCP door all take an authenticated account; the brief itself does not ask for sign-in, and DECISIONS.md, "Accounts in the first version", says why it is here.

## EP-03 Formats

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-030](DT-030-pdf-engine-runner.md) | Run the PDF engine as a locked-down long-lived service | proposed | P0 | M | DT-001, DT-014, DT-095 | brief |
| [DT-059](DT-059-pdf-runner-child-processes.md) | Run PDF engine jobs as recorded child processes with a deadline | proposed | P0 | M | DT-017, DT-030, DT-057, DT-094 | brief |
| [DT-038](DT-038-pdf-translator-bridge.md) | Bridge the PDF engine's translator calls to our pipeline | proposed | P0 | M | DT-024, DT-059, DT-094 | brief |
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
| [DT-096](DT-096-system-glossary.md) | Run every translation with the system glossary | proposed | P0 | M | DT-020, DT-024, DT-029, DT-038, DT-040, DT-045, DT-080 | project |
| [DT-026](DT-026-user-glossary.md) | Let an account keep its own glossary and choose it for a translation | proposed | P1 | M | DT-031, DT-040, DT-042, DT-096 | project |
| [DT-097](DT-097-glossary-screen-and-choice.md) | Add the glossary screen and the glossary choice to the web interface | proposed | P2 | S | DT-026, DT-041, DT-076 | project |
| [DT-084](DT-084-add-terms-and-copy-a-glossary.md) | Let a user add terms to an existing glossary and change a value only in a copy of their own (deferred) | proposed | P3 | M | DT-026, DT-097 | deferred |
| [DT-081](DT-081-chat-backend.md) | Add a chat that edits a finished translation through tools | proposed | P2 | M | DT-040, DT-080 | project |
| [DT-082](DT-082-chat-panel.md) | Add the chat panel to the web interface | proposed | P2 | S | DT-041, DT-081 | project |
| [DT-025](DT-025-hosted-fallback-engine.md) | Add a hosted fallback translation engine behind the same adapter (deferred) | proposed | P3 | S | DT-028 | deferred |

DT-096 is in the first list by a ruling of this project, and DT-041 needs it as well. The ruling is that a translation always runs with a glossary, and the system glossary with its seed makes that true in the version that ships; DT-098 A2 checks it on the fresh clone, and the result screen (DT-041 A4) reads its route. The account's own glossary and the choice are behind the cut. DT-051 is `if time` because the closed tool list and the numbers-and-identifiers check of DT-080 already bound what a hostile document can do; it is the first `if time` ticket to keep, since the brief lists input sanitization.

## EP-05 MCP door

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-049](DT-049-personal-access-tokens.md) | Issue personal access tokens for the MCP door | proposed | P0 | M | DT-040, DT-043 | brief |
| [DT-042](DT-042-mcp-server.md) | Ship the MCP server on the same core as the REST API | proposed | P0 | M | DT-019, DT-040, DT-045, DT-049, DT-094 | brief |
| [DT-066](DT-066-mcp-recipe-and-live-run.md) | Document the MCP recipe and prove it from a current editor client | proposed | P0 | M | DT-042 | brief |
| [DT-048](DT-048-history-and-tokens-screens.md) | Add history and tokens screens to the web interface | proposed | P2 | M | DT-041, DT-049, DT-066, DT-076 | if time |

DT-048 is `if time` because every action on its screens is available through the API, and DT-066 A2 creates a token with one command. It no longer depends on a glossary ticket; the glossary screen and the choice are DT-097.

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
| [DT-063](DT-063-observability-and-runbook.md) | Make the service answerable at 3am | proposed | P1 | M | DT-022, DT-028, DT-037, DT-040, DT-043, DT-057, DT-059, DT-095 | brief |
| [DT-072](DT-072-product-acceptance-suite.md) | State three product acceptance criteria of our own and prove each with one command | proposed | P0 | S | DT-031, DT-039, DT-047, DT-065 | brief |
| [DT-062](DT-062-file-attack-suite.md) | Run the file attack suite through both doors | proposed | P1 | M | DT-032, DT-042, DT-052, DT-053, DT-054, DT-055, DT-056, DT-059 | brief |
| [DT-077](DT-077-administrator-application.md) | Run the administrator application as its own service with an overview of service health and accounts | proposed | P1 | M | DT-043, DT-063, DT-076 | project |
| [DT-087](DT-087-admin-accounts-and-roles.md) | Manage accounts and roles in the administrator application (deferred) | proposed | P3 | S | DT-053, DT-077, DT-083 | deferred |
| [DT-088](DT-088-admin-jobs-view.md) | Show jobs that need attention in the administrator application (deferred) | proposed | P3 | S | DT-063, DT-067, DT-077, DT-083 | deferred |
| [DT-089](DT-089-admin-usage-and-cost.md) | Show usage, cost and the product's measures in the administrator application (deferred) | proposed | P3 | S | DT-064, DT-077, DT-083 | deferred |
| [DT-090](DT-090-admin-system-glossary.md) | Edit the system glossary in the administrator application (deferred) | proposed | P3 | S | DT-077, DT-083, DT-096 | deferred |
| [DT-091](DT-091-admin-settings.md) | Change plans and their limits in the administrator application (deferred) | proposed | P3 | S | DT-077, DT-078, DT-083 | deferred |
| [DT-092](DT-092-approve-system-glossary-additions.md) | Approve additions to the system glossary in the administrator application (deferred) | proposed | P3 | S | DT-077, DT-083, DT-084, DT-090 | deferred |

DT-062 is marked `brief` because its A2 is the strongest proof of the layering the brief weighs: the same corpus gives the same verdict through both doors. The brief can be passed without it, on the tests of DT-045 A1 and DT-042 A2, which is why it sits in the second list of the cut line.

## EP-08 Delivery

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-071](DT-071-prompts-and-decisions.md) | Complete PROMPTS.md and DECISIONS.md with measured numbers and stated cuts | proposed | P0 | M | DT-007, DT-047, DT-060, DT-061, DT-064, DT-076 | brief |
| [DT-070](DT-070-readme.md) | Write the README so a reviewer can run, verify and question the service from it alone | proposed | P0 | M | see the ticket | brief |
| [DT-098](DT-098-brief-test-procedure-on-fresh-clone.md) | Run the brief's test procedure on a fresh clone | proposed | P0 | M | every ticket of the first list of the cut line; see the ticket | brief |
| [DT-099](DT-099-final-compliance-audit.md) | Audit the finished repository against the assessment and publish it | proposed | P0 | M | DT-098 | brief |

## EP-09 Review fixes

The review of the first five pull requests of the stack (#6 DT-001, #4 DT-002, #7 DT-007, #2 DT-095, #3 DT-046) found 30 defects that are still in the consolidated branch. Each ticket below groups the findings of one code boundary; its Context lists them.

| ID | Title | Status | Priority | Size | Depends on | Needed for |
| --- | --- | --- | --- | --- | --- | --- |
| [DT-100](DT-100-account-data-and-google-linking.md) | Keep password hashes out of every response and refuse to link Google sign-in to an unproven password account | proposed | P0 | M | DT-001, DT-043 | brief |
| [DT-101](DT-101-database-passwords-only-where-needed.md) | Give the API and worker containers only the application database credentials, and make the compose check see every place a password can hide | proposed | P0 | M | DT-001 | brief |
| [DT-102](DT-102-workspace-checks-fail-closed.md) | Make the workspace checks fail when git fails and hold the API and worker to Jest | proposed | P1 | S | DT-001 | project |
| [DT-103](DT-103-record-checks-check-content.md) | Make the decision-record checks compare content, and the history gate scan every ref whatever the git config | proposed | P1 | M | DT-002 | project |
| [DT-104](DT-104-queue-record-evidence.md) | Make the queue probes prove what record 0004 says, and correct the record where they do not | proposed | P1 | M | DT-002, DT-103 | project |
| [DT-105](DT-105-generators-fixes.md) | Make the generators read only code maps, never skip their acceptance test, and record what landed | proposed | P2 | M | DT-007 | if time |
| [DT-106](DT-106-deadlines-exact-and-pinned.md) | Make deadline arithmetic exact over the whole accepted range and pin every relation at its edge | proposed | P1 | M | DT-095 | brief |
| [DT-107](DT-107-interface-package-fixes.md) | Make the interface package's brand and colour checks cover the whole repository, keep caller hints on fields, and enforce the spacing scale | proposed | P2 | M | DT-046, DT-076 | if time |

DT-100 and DT-101 are `brief` because the brief's security requirement and its "kill and restart" review read the stack as a reviewer would attack it. DT-106 is `brief` because "nothing should hang forever" rests on the relations it pins. DT-105 and DT-107 are `if time`: the submission stands without them, and the defects they fix are in checks and in interface details, not in a path a translation takes.

## Order of work

The longest chain in the dependency graph has 14 tickets: DT-001, DT-020, DT-018, DT-021, DT-029, DT-024, DT-038, DT-039, DT-065, DT-061, DT-071, DT-070, DT-098, DT-099. Chains of the same length run through DT-045 or DT-057 in place of DT-029, and through DT-043, DT-078 and DT-045 in place of DT-018, DT-021 and DT-029, since the intake now reads its limits from the account's plan. The kill-the-worker proof, DT-047, is reachable after six of them (wave 7), the whole-stack proof DT-073 in wave 8, the MCP recipe (DT-066) in wave 9, and a PDF through the browser (DT-075) in wave 10, one wave after the web interface, which now waits for the system glossary whose replacements it shows.

A wave is the earliest position a ticket can take. Tickets in one wave do not depend on each other and own disjoint paths. The waves count the "Runs after, when they ship" tickets as predecessors, which is why DT-063 is in wave 8 and not 7 (it runs after DT-052) and DT-077, which depends on it, in wave 9.

| Wave | Tickets |
| --- | --- |
| 1 | DT-001, DT-002 |
| 2 | DT-003, DT-005, DT-006, DT-007, DT-009, DT-011, DT-012, DT-013, DT-014, DT-015, DT-016, DT-019, DT-020, DT-037, DT-046, DT-094, DT-095 |
| 3 | DT-004, DT-008, DT-017, DT-018, DT-027, DT-028, DT-030, DT-043, DT-056 |
| 4 | DT-021, DT-023, DT-036, DT-058, DT-069, DT-074, DT-076, DT-078 |
| 5 | DT-022, DT-029, DT-045, DT-057 |
| 6 | DT-024, DT-040, DT-050, DT-059, DT-068 |
| 7 | DT-031, DT-032, DT-038, DT-044, DT-047, DT-049, DT-052, DT-054, DT-055, DT-064, DT-067, DT-080 |
| 8 | DT-039, DT-042, DT-051, DT-053, DT-060, DT-063, DT-073, DT-081, DT-096 |
| 9 | DT-026, DT-041, DT-062, DT-065, DT-066, DT-077 |
| 10 | DT-048, DT-061, DT-072, DT-075, DT-079, DT-082, DT-097 |
| 11 | DT-071 |
| 12 | DT-070 |
| 13 | DT-098 |
| 14 | DT-099 |

## Cut line

The deadline does not hold 83 tickets. Everything the brief requires is built first. Three lists, with what each cut costs against the brief. The first list is computed by a script from the files: it starts from the ticket that owns each row of the requirement table below, adds DT-067, DT-098 and DT-099, and follows `depends_on` until nothing new is added. It is closed: no ticket in it depends on a ticket outside it. A ticket that is cut is listed in DECISIONS.md by DT-071 A2, and the four tickets that describe or exercise it take the cut form their Context states.

First list, 65 tickets. "Brief" names the rows of the requirement table the ticket owns. "Needed by" names one ticket of this list that depends on it; such a ticket is here because of how this project chose to meet the brief, and the brief's wording alone does not ask for it. "Project ruling" marks the one ticket that is here by decision and not by the brief or a dependency.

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
| DT-076 | Needed by DT-041 |
| DT-078 | Needed by DT-045 |
| DT-080 | Brief: HR-3, Q-3 |
| DT-094 | Needed by DT-070; a requirement of this project that ships in the first version |
| DT-095 | Needed by DT-021 |
| DT-096 | Project ruling: a translation always runs with a glossary; checked on the shipped product by DT-098 A2 |
| DT-098 | Brief: How We Test, every step |
| DT-099 | Brief: Before Submitting |

Second list, 15 tickets, built after the first list in this order, with the loss if a ticket is cut. The order of its first two groups is decided (DECISIONS.md, "The interface package, the administrator screen and account settings come before the YouTube link"). First come the interface package with Storybook as its own service, the one screen of the administrator application with roles and service health, and the account settings with the plan and its limits: DT-076 and DT-078 are already in the first list, so this group adds DT-077 and DT-079. Second come translating from a YouTube link (DT-011, DT-032) and choosing a glossary (DT-026 for the account's own glossary on both doors, DT-097 for the screen and the field on the web form); the system glossary itself, DT-096, is in the first list. The rest follows.

| Ticket | What is lost against the brief if it is cut |
| --- | --- |
| DT-077 | No administrator application; service health is read from the readiness routes and the on-call route, and the README names no administrator address (cut form of DT-070) |
| DT-079 | No Settings screen and no upgrade button; a user learns a limit only from the error that names it, which the brief accepts |
| DT-011, DT-032 | No YouTube link as a source; the audience named in the README uploads a subtitle or Markdown file, and DECISIONS.md states that cost |
| DT-026 | No glossary of the account's own; every translation runs with the system glossary, and the brief lists a glossary among the ideas and does not require one |
| DT-097 | No glossary screen and no glossary choice on the web form; the choice stays available through the API and the MCP tool |
| DT-048 | No history or tokens screens; each action stays available through the API |
| DT-051 | Input sanitization for model calls rests on the closed tool list and the check alone |
| DT-056, DT-062 | No proof that both doors give the same verdict for the same hostile file; each safety ticket keeps its own tests |
| DT-052, DT-053 | No malware scan and no account block; the project's own rule on malicious uploads is unmet, the README says so in the cut form of DT-070, and the procedure of DT-098 submits no antivirus test file |
| DT-009 | Records 0003, 0005 and 0014 are missing from the decision list; the choices stand on runs that are not written up |
| DT-006 | No dated proof that pins are current |
| DT-003 | The README shows the architecture as text and one diagram |

Third list, cut first (18 tickets): DT-081 and DT-082 (chat: outside the brief; the model stage required by the brief is DT-080), DT-069 (prototype of the history, tokens, glossary and chat screens), and the 15 deferred tickets, which are already unscheduled: DT-025, DT-033, DT-034, DT-035, and DT-083 to DT-093.

## Kill and restart, traced

For each moment a `docker compose kill` can land, the acceptance line that owns the outcome.

| Situation at the kill | Outcome | Owning lines |
| --- | --- | --- |
| Upload being received, API killed | Nothing at the final storage key; the row with its lease exists before any byte; the reaper in the API process closes the row once the lease has lapsed and deletes the partial file, with no worker restart needed, and leaves alone an upload that still sends bytes, however many leases it lasts | DT-017 A6, DT-050 A1, DT-067 A1, A7 |
| `prepare` queued | The job row and its item were committed together and are still there | DT-045 A6, DT-021 A2 |
| `prepare` running | The item is delivered again and continues: units and their items are written in bounded batches, each its own fenced transaction, and a batch already committed is not written twice, so one set of units and one item per unit remain; `finalize` is not enqueued before the last batch has marked the units complete; detection is a ledger call and is not made twice | DT-024 A1, A6, DT-021 A4 |
| Database slow or its pool exhausted during a fenced write | The transaction ends at its derived timeout or the connection wait, the error is mapped at one place, the item is delivered again and no failure attempt is consumed | DT-020 A4, DT-021 A5, DT-057 A4, DT-095 A2, A3 |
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
| Long handler still alive | Its item is not delivered a second time while it is inside its handler deadline; every deadline relation is checked at start on the shipped table | DT-057 A3, A6, DT-095 A2, DT-065 A2 |
| Handler stuck with a live heartbeat | At its handler deadline the handler is cancelled, and a handler that ignores the cancel takes its worker process down; a failure `handler_deadline_exceeded` is counted, so the item ends dead at the failure maximum and cannot be held forever | DT-057 A3, A4 |
| Job past its deadline, whatever its items do | The reaper fails it within one supervision interval through the transition function with `job_deadline_exceeded`; items delivered afterwards complete without work. Cancelling a handler that still runs is cooperative: within one heartbeat interval its item is completed without work and its signal raised, so its next write is refused and its engine, provider and PDF calls end on the signal. The deadline of a text job grows with the file, so the largest accepted file can finish | DT-057 A5, DT-095 A1, DT-028 A4, DT-059 A2, DT-020 A3, DT-045 A6, DT-054 A2 |
| Kill late in a 200-page PDF | The run restarts from the first page and pays the layout time again; the job deadline holds one restart at any moment, proved by a kill at 75 percent, and the measured total is in the README | DT-065 A5, DT-070 A5 |
| Repeated kills during one job | Kills, expiries and stops consume no failure attempt; a delivery cap ends an item that never completes | DT-057 A4, A5, DT-047 A3, DT-065 A3 |
| Graceful stop | The item in hand is finished or released inside the grace period | DT-057 A7, DT-047 A4 |
| After any restart | No child process of an earlier run, no run row left `requested` or `running`, empty work directories, and no open upload row once the lease has lapsed | DT-047 A6, DT-073 A3, DT-059 A7 |

## Requirement to ticket

Every requirement of the brief has one owning ticket with the acceptance items that prove it, and supporting tickets where another ticket carries part of the proof. Two are met with a stated trade-off, and DT-071 A3 writes each into DECISIONS.md under its own heading: "translates the content using an LLM" (a machine translation engine translates and the model improves the result, on the PDF path too) and the `openai-agents` package (the JavaScript Agents SDK is used). One is answered only in part: the brief's question about making the service fast "before and after" has a measured comparison in DT-061 A2 and a count of engine calls saved in DT-047 A1, and no timing of the memo's benefit.

Three passages of the brief have no row of their own, each for a stated reason. "Agency" (section 1) describes how the author is expected to work, with judgment and without being told every step; no acceptance line can prove it, and what it leaves behind is read in DECISIONS.md and PROMPTS.md, whose completeness DT-071 A2, A3 and A6 check. The step "Read the code, then talk it through" is a conversation after submission and is no ticket matter; what prepares it is that every decision has a record with its reason (DT-002 A1, A2) and every cut is stated (DT-071 A2). "Tests that pin down behaviour worth protecting" (What Impresses Us) is the same requirement as EV-2f and is owned there: DT-008 A1 runs the suite, and the mutation lines of every ticket are what show that a test pins behaviour.

| Ref | Requirement of the brief | Owner | Supported by |
| --- | --- | --- | --- |
| MVP-1 | A web interface that accepts PDF uploads | DT-075 A1 | DT-041 A7, DT-040 A1, DT-054 A1 |
| MVP-2 | Translates the content using an LLM | DT-039 A5 | DT-080 A1, A2, DT-024 A2, DT-071 A3 |
| MVP-3 | Outputs a translated PDF | DT-039 A2, A3 | DT-059 A4 |
| MVP-4 | Containers killed and restarted mid-translation: nothing hangs forever, nothing silently lost or corrupted | DT-073 A1 | DT-047 A1, A2, A3, DT-057 A1, A2, DT-065 A1, DT-067 A1, A7, DT-098 A4 |
| HR-1 | Backend: your choice of language and framework | DT-005 A1, A4 | DT-001 A2, DT-005 A2, A3 |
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
| EV-2c | Concurrency: two users and one 200-page document arriving at the same time | DT-061 A2 | DT-061 A1 (the accounts, their plan and zero limit refusals), DT-065 A5, DT-078 A7 |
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
| EV-4 | PROMPTS.md: delegated, at least three rejected or corrected cases, an honest failed approach | DT-071 A6 | DT-099 A4 |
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
