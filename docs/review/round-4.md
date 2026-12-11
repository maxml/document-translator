Names of unrelated projects and local paths are replaced with neutral phrases.

# Backlog review, round 4

Scope: the working tree against commit 2fcc057 in `docs/backlog`: 42 files changed and 16 created, now 96 tickets. I also read the root files of commit 5cc5ec9 (README.md, DECISIONS.md, PROMPTS.md, .env.example). The specification for this round is items 41 and 42 of the decision log, read in Ukrainian first.

What I read:
- **In full:** the 16 new tickets, plus DT-026, 041, 048, 004, 069, 020, 057, 080, 099 and 001.
- **By diff, with the context of each changed paragraph:** DT-002, 005, 007, 009, 018, 021, 040, 043, 044, 045, 053, 054, 055, 063, 070 and 071.

The graph, citations and hygiene were checked by script. The pg-boss 12.41.0 source in `research/07-probes` was checked for the queue-schema question.

The owner's rulings are mostly in acceptance lines, and the stack conversion is clean of Drizzle, Vitest and Express leftovers in the test plans. The failures are where the rulings meet each other:
- The no-starter rule meets the frozen first fragment of PROMPTS.md.
- The Prisma transaction timeout meets the size of a document.
- The administrator service shares the API's session and its cookies with the web app.
- The "every screen in Storybook" rule has no owner for its full run.
- The glossary rulings leave a term's shape undefined.

## Findings, most severe first

### U1. Blocker. DT-099 A6 cannot pass: the repository will mention the starter in at least a dozen sentences, and the tickets freeze or require most of them

Coordinator's ruling and DT-099 A6: "exactly one sentence about the starter shall remain", in DECISIONS.md. The places that break it:

1. **PROMPTS.md, frozen.** As committed in 5cc5ec9, it mentions the starter in five sentences: correction 7 ("Nx because my starter already uses it"), correction 9 ("Replacing parts of my starter ... The starter's Fastify adapter, Prisma and Jest st[ay]"), correction 11 ("The agent that upgraded the starter"), self-correction 2 ("My starter repository has ADRs for the stack") and self-correction 6 ("The upgrade of the starter showed ..."). Lines 14–15 also name the models and the review routing ("Claude Sonnet 5.5", "GPT-6.1 (a different model family)"), which DT-099 A6's term list ("subscription or model-routing details") must remove.
   - DT-007 freezes that text: "The first fragment itself stays byte-equal to the files as they were", and only a `TODO(placeholder)` paragraph can be replaced (A6).
   - DT-071 A6 requires "the nine corrections named in Context shall each still be present", found by key phrases.
   - DT-099 must_not_touch PROMPTS.md.
   - So no ticket may remove those sentences, and DT-099 A6 must fail.
2. **DECISIONS.md has no starter sentence at all** (`grep -i starter DECISIONS.md` finds nothing), and no ticket is told to write the one allowed sentence. DT-001 says "the one place that mentions where the workspace came from is a single sentence in DECISIONS.md", but it does not own DECISIONS.md (must_not_touch). A6's "one sentence that mentions the starter" therefore counts zero.
3. **The ADRs are told to say more.** DT-005 Context, record 0001's decision: "The starter ships and wires Fastify, so replacing it would cost work for no measured gain". The same sentence is given for Prisma and Jest in DT-009 (records 0005 and 0014), and DT-005 says "the one the starter ships and wires". These become repository text.
4. **DT-001 A8 publishes a deny list in the repository.** It compares tracked files with "names, package scopes and sentences in `tools/submodules/foreign-content.json`". That file names the starter's package scopes, in the repository. DT-099's own deny list is "kept outside it, because a list of private names in a public repository would publish them".

**Smallest fix,** before DT-007 starts, because DT-007 records the baseline "from the files as they stand on the day this ticket starts":
- Edit the root PROMPTS.md now: say "the workspace this project began from" in the five sentences, and reduce lines 14–15 to roles without model names.
- Add the one sentence to DECISIONS.md now.
- In DT-005 and DT-009, replace "The starter ships and wires X" with the coordinator's permitted form, "the workspace this project began from already ships and wires X". See U9 for why that form also cannot be the reason.
- Move DT-001's foreign-content list outside the repository, or make it patterns that name nothing.

### U2. Major. The 10-second fenced transaction bounds the largest transaction of a job, and nothing relates it to document size: a large document fails its `prepare` three times and dies

The rules that combine:
- DT-024: `prepare` is "one per job: parse, split, store the document, blocks and units, enqueue one `unit` item per unit, in one transaction", and "Every write these handlers make goes through `fencedWrite`".
- DT-057 base values: "Fenced transaction timeout, connection wait ... | 10, 4".
- DT-021: "a transaction that passes its timeout is reported as `fenced_write_timeout`, a retryable failure of the handler".
- DT-057 A4: three reported failures end the unit dead and the job `failed`.

**Concrete failure.**
- A long Markdown or subtitle document, up to the page ceiling of 400 pages, inserts thousands of block and unit rows and thousands of pg-boss jobs inside one Prisma interactive transaction on a loaded machine.
- Past 10 s it rolls back with P2028. The next delivery does the same work and fails the same way, and after three attempts the job fails.
- No line measures how long `prepare` takes at the ceiling.

**Other gaps in the same area.**
- The table's "their sum is under the heartbeat" is not in the `assertDeadlines` list, so nothing checks it.
- No relation ties the timeout to the work inside any fenced transaction: `prepare`, `finalize` writing back, or the bridge's block store under concurrent requests.
- Connection-pool waits past 4 s (Prisma P2024) are not mapped at all. Bridge requests at `--qps 8`, each opening a fenced transaction, are where this bites.

**Smallest fix.**
- In DT-024, split `prepare` into a fenced write per batch of units, with an idempotent batch key, or bulk-insert the units and items with one `createMany` and one pg-boss `insert`.
- Add a DT-061 line that measures `prepare` of a page-ceiling document under the load-test conditions.
- In DT-057, add the relations "transaction timeout + connection wait < heartbeat" and "transaction timeout ≥ measured `prepare` at the ceiling × 2".
- `packages/db` maps P2028 and P2024 to named retryable errors next to `uniqueViolation`.

### U3. Major. Three tickets read the deadlines module before it exists

- **DT-021** (wave 4) A5: "`fencedWrite` shall open its Prisma transaction with the timeout and the connection wait of the deadlines module passed explicitly".
- **DT-020** (wave 2): "a caller passes the timeout, taken from the deadlines module".
- **DT-078** (wave 4) refers to "the page ceiling the deadlines module is validated for (DT-057 A6)".

`packages/config/src/slices/deadlines.ts` is owned by DT-057 (wave 5), which depends on DT-021. So the executor of DT-021 either creates a file it does not own or hard-codes the values, and a session that cannot ask will do one of the two. Found by script: tickets that name the module without DT-057 among their ancestors are DT-014, 020, 021, 022, 028, 029, 030 and 078.

**Smallest fix.** DT-007 creates `deadlines.ts` as a typed table with the base values of DT-057's table and no relations. DT-057 owns the relations, the derived values and `assertDeadlines`. Alternatively, DT-021 takes both values as constructor arguments, and its tests pass them in.

### U4. Major. DT-077 A4 cannot pass: most compose services have no health check to read, and the ticket may not add one

DT-077 A4: "a service that is in the compose configuration and has no row shall fail the test", with the rows "taken from the readiness checks and the worker health endpoint of DT-063", which "this ticket reads and does not reimplement". must_not_touch also includes `apps/api/src/ops/**`.

- DT-063 A2 has checks for the database, queue, translation engine, PDF engine, provider key and scanner, and A7 has worker health.
- There is nothing for `web`, `admin`, `storybook`, the parser sandbox, the transcript-fetch service or the one-shot `migrator` (DT-020 `compose/migrate.yml`), which exits after it runs.
- So the comparison with `docker compose config --services` is red on the first run.
- A restart of the API also clears the in-memory "last check" times, and the ticket gives no first state.

**Smallest fix.**
- DT-063 A2 adds one HTTP check per compose service, discovered from a label each fragment declares (for example `x-health-url`). One-shot services are shown as `completed`.
- DT-077 A4 states the state shown before the first check after a restart (`unknown`).

### U5. Major. The administrator application shares the translator's session and cookies: an administrator's translator session passes the administrator routes, and signing in to one application can sign the browser out of the other

- **What the routes accept.** DT-077 A3 refuses "without a session, with a user's session or with a personal access token". An administrator's session created on the translator passes `requireAdministrator`, so the separate sign-in route of A2 is bypassed. DT-090 A3 (deferred) later requires that "an administrator's translator session" is refused. The two lines disagree.
- **Cookies ignore ports.** Both applications run on one host on different ports. With one session mechanism (DT-043), the two applications overwrite each other's session cookie, and the admin port is same-site with the web port, so SameSite gives it no protection.
- **CORS.** No line states which origins may call the API with credentials.

**Smallest fix.** DT-077:
- `POST /admin/session` creates a session with audience `admin`, under its own cookie name. Every route of `admin-overview` requires that audience.
- New A3 cases: an administrator's translator session gets `admin_role_required`; signing in on one application leaves the other's session valid.
- State the CORS origins.

### U6. Major. "Every screen comes from the package and shows in Storybook" has gaps in ownership and in ordering, and its full check has no owner

1. **DT-076 deletes files it does not own.** Context: "the sample stories are deleted, the web application keeps no Storybook configuration". DT-076 owns nothing under `apps/web`; DT-001 owns `apps/**` and DT-041 owns `apps/web/**`.
2. **DT-046 A3 needs DT-076's work first.** It requires "`pnpm nx run ui:build-storybook` exits 0 with the typography story". DT-046 is wave 2, and the Storybook moves into `packages/ui` only with DT-076 in wave 4. Until then the target does not exist.
3. **The full inventory check runs nowhere.** DT-076 Test plan: "the run without a filter joins the CI job once the building tickets have landed". No ticket owns adding it. Every acceptance line runs it with `--ticket`, so a state whose builder never runs (a cut DT-077, DT-079 or DT-082) is never checked.
4. **Cuts cannot leave the inventory.** DT-076 says "a screen that is cut leaves the inventory in the change that records the cut (DT-071 A2)", but DT-071 owns only `tools/docs-check/**`, the inventory belongs to DT-004 and DT-069, and DT-041 "Must not: Edit the inventory".

The owner's ruling "check that every screen really ends up in Storybook" (translated from Ukrainian) therefore has no gate.

**Smallest fix.**
- Add `apps/web/.storybook/**` and the sample stories to DT-076's owns, as removals.
- Move the Storybook target check out of DT-046 A3 into DT-076.
- The unfiltered check reads DT-071's `cuts.json` and skips states whose `built_by` is cut. DT-098 A8 runs it without a filter.

### U7. Major, needs the owner before DT-026 starts. The glossary: what a term is, "always" behind the cut line, and a seed with no loader

1. **What is undefined.** Ruling 20 defines matching on a single correct form. The post-correction replaces an output word with "a term" ("one term per line"), and the hint goes to the engine. Ruling 41 speaks of a term the glossary "does not hold" (added directly) and of replacing "an already accepted value" (only in a copy). A value needs a key.

   Not defined:
   - what identifies a term (its exact form, its case-folded form, or a source word);
   - what a "value" is;
   - what the engine hint sends, since a terminology hint needs source→target pairs.

   DT-026 Open question and DT-084 Open question both leave it with "Default: none". DT-026 sets the line format and the stored schema (`glossary.prisma`), so a later choice of pairs means a format change and a data migration.

   **Smallest decision** to put to the owner: a line is either `form` or `source = form`. The key is the source, or the form itself when there is no source. The value is the form. Post-correction matches only forms, exactly as ruling 20 says. "Add a missing term" means a new key. "Change a value" means the same key with another form, allowed only in a copy.
2. **"Always" sits behind the cut line.** The ruling is "always an active glossary of someone's" (translated from Ukrainian). DT-026 is in the second list, and its cut form in INDEX is "No glossary; the brief lists it among the ideas and does not require it". Ruling 42 puts "the choice of a glossary" (translated from Ukrainian) in the second group, not the system glossary itself.

   Smallest fix: split DT-026. The system glossary with post-correction and the memo key goes in the first list, and the `own` choice (both doors) in the second. Then the cut form keeps "every translation runs with the system glossary".
3. **The seed has no step that loads it.** DT-026 A2: "When the migration step has run ... the system shall hold the system glossary with the terms of `packages/glossary/seed/system.txt`", and "a changed seed file shall give a new version on the next run". `prisma migrate deploy` cannot read a text file, and `compose/migrate.yml` and `packages/db/**` belong to DT-020.

   Smallest fix: DT-020 provides a seed slot (the migrator runs every discovered `packages/*/seed/load.mjs` after `migrate deploy`), and DT-026 owns its loader.

At the other entries "always" holds:
- REST and MCP share the intake field, defaulting to `system`, and refuse `none` (A3).
- A job records its glossary and version.
- An absent seed refuses work (A2).
- The PDF bridge runs the same post-engine step.
- The memo key carries the glossary's identity and version (A7).

One cost of that key: with an engine that takes no hint (LibreTranslate), the engine request does not depend on the glossary, so each new system version misses the memo for every string. That costs only time, but the key should hold the glossary only when a hint was sent.

### U8. Major. The visible improvement record: one mutation is vacuous, and PDF has no document order and no total

DT-080 A6 stores the record "in the fenced write that stores the block's result", and its reader test goes through the route after an API restart. That part is sound.

**A vacuous mutation.** "Second mutation: write the record on a connection outside the fenced write; the paused-worker case of A7 goes red with a record from the stale attempt". A7 asserts the turns, the block's final text and one `settled` success; it reads no improvement record. The mutation survives.

**PDF.**
- A6 returns records "in document order", but a PDF block has no position: "the engine passes neither a page nor a position" (DT-038).
- The event carries "the number of flagged blocks of the job", but for a PDF the total is unknown while it runs (DT-040 A4), and DT-041 A2 shows "handled of flagged".
- A repeated string is one record shown N times in the output.

**Restarts.** "the number handled so far" is not said to be computed from the stored records, so after a restart it can go back to zero.

**Smallest fix.**
- DT-080 A7 asserts the record count per block and that the stale attempt wrote none.
- For PDF: order records by the first request time, show "handled" with no total, and add the occurrence count to the record.
- Compute "handled" from the records.

### U9. Major. The ADR decisions say "equivalent" in other words, and lean on the starter as the reason

DT-002 A2 forbids a general claim that the options are equivalent and reads the phrases from `wording.json`. The decision sentences DT-005 and DT-009 prescribe:
- "on the questions the run asked, no difference decides anything for this product";
- "The differences that were not measured are not risks this product carries in its first version";
- "The starter ships and wires X, so replacing it would cost work for no measured gain".

**Why that is a problem.**
- The first two are the general equivalence claim the owner objected to ("it does not seem to me that they are really that similar to each other", translated from Ukrainian), in words the list will not contain.
- The second is false for Prisma in this product. "Connection pool exhaustion" and "nested transactions" are listed as not measured, and this design holds a pooled connection inside every fenced transaction for up to 14 s (U2).
- The third is ruling 33, "because it is so in the starter" is no reason (translated from Ukrainian), which DT-002 Context restates ("is no reason for it on its own") and then lets back in.

**Smallest fix.**
- The decision states the project's choice and the measured rows that favour it: Fastify, peak memory 148 against 160 MiB and identical MCP output; Prisma, cold start 0.87 against 2.87 s and the obligations listed; Jest, the project's ruling with the ESM flags it costs.
- For each difference that was not measured, say whether this product is exposed, and name the ticket that would show it.
- Add "no difference decides" and "not risks" to `wording.json`.

### U10. Medium. The web application's test runner is unnamed, and one command uses a flag Jest 30 removed

- **The runner.** DT-001: "the web application keeps the runner it was generated with". DT-009: "the web application keeps the runner the starter gives it". The owner said "just give me jest, why vitest?" (translated from Ukrainian). Which runner the web app uses is not stated, and a session that cannot ask cannot check.
- **The flag.** DT-041 A8: `pnpm nx test web --testPathPattern slots`. Jest 30 renamed that option to `--testPathPatterns`, and Vitest has no such option, so the command fails on either runner.

Smallest fix: name Jest for `apps/web` too (or record the owner's exception), and write the command as `--testPathPatterns`.

### U11. Medium. "Translations at once" is enforced as uploads at once, and nothing says what a limit change does to a job already accepted

- **The label.** DT-055 A4 enforces "the number of translations at once of its plan" as the account's share of upload slots, and DT-078 Open question confirms that "a limit on jobs that are queued or running for one account is enforced nowhere".
  - DT-079 A1 shows it as "translations at once".
  - DT-086 A1 asserts "a subscribed account runs a third translation at once and a free account is refused".
  - The owner's prototype block read "2 parallel uploads", and the subscription ruling says "more parallel translations" (both translated from Ukrainian).
  - So the label shown to the user is false for what is enforced, and the deferred ticket tests something that does not exist.
- **Mid-job changes.** DT-078 A3 covers "the next upload" only.

Smallest fix:
- Name the column `uploads_at_once` and the label "uploads at once". A jobs-in-flight limit is a fifth column, added when DT-086 is scheduled.
- Add a DT-078 line: "limits are read at intake only; a job keeps the limits it was accepted under".

### U12. Medium. DT-099 A4's exception for quoted marker names is judged by hand

DT-099 A4: "`git grep -n "TODO(placeholder)"` prints only lines the statement list records as quotations of the marker's name". Which lines count as quotations is decided by the auditor, so any real marker can be recorded as a quotation. The owner's ruling is that no marker remains.

Smallest fix:
- Exclude `docs/backlog` by path, as A5 already does for the path grep.
- Make every check and generator build the marker string at run time.
- The command becomes `git grep -n "TODO(placeholder)" -- . ':!docs/backlog'` prints nothing.

### U13. Medium. DT-078 A2's architecture check is a heuristic that can pass vacuously

DT-078 A2: "a comparison of a file size, a page count or a count of translations in flight against a literal number or a configuration value ... shall fail". Nothing says how a parser recognises a "file size": a renamed variable escapes it.

Smallest fix:
- Name the enforcers in the check: the release gate, the HTTP edge length check and slot share, and the page check.
- Assert that each calls `limitsFor`, and that the intake and limits slices export no size, page or slot number except the named ceilings.

### U14. Minor. The Prisma choke points are advisory, and the locking query has no stated type

- **`uniqueViolation` is the choke point by convention only** (DT-020 A4). Nothing forbids `e.code === 'P2002'` elsewhere. Add a lint rule that rejects `P20xx` literals outside `packages/db`.
- **The lock query.** The `SELECT ... FOR UPDATE` on the pg-boss job row in `fencedWrite` must be raw SQL, because the queue schema is not modelled. No line says how its result is typed. TypedSQL (`prisma generate --sql`) needs a live database at generate time, which the image build does not have. State `$queryRaw` with a declared row type and a runtime check of the two columns.
- **Sound in this area:**
  - the plain-SQL migrations for the trigger and grants (DT-020 A3, A6) and the pg-boss schema (DT-021 A6, with a test that the migration equals the plan of the installed version);
  - `createQueue` under the `app` role: I checked pg-boss 12.41.0 `create_queue`, which creates a partition only with `partition: true` (default `false`) and otherwise only inserts a row, so no DDL at run time;
  - migration ordering by name with a refusal on an out-of-order unapplied folder (DT-020 A8). It does give dependency order across domains when a dependent ticket's branch grows from its dependency's branch. Two independent branches merged in the opposite order will be refused on an existing database. That is correct, but no ticket says the fix is to re-date the unapplied folder, and it should.

### U15. Minor. DT-076 A2 forbids intrinsic elements in layout files, and the workspace's styling setup is not addressed

Next.js requires `<html>` and `<body>` in the root layout and in `global-error`. Mutation for A2: "allow intrinsic elements in files named `layout` ... the test goes red". The ticket must name the allowed form, for example `RootDocument` from `packages/ui`. It also does not say whether a `className` passed to a package component, or the workspace's Tailwind setup in `apps/web`, counts as "declares a style".

### U16. Minor. "Left/right" is tested as "before/after"

The ruling is "source language on the left, translation language on the right" (translated from Ukrainian). The tests are worded as order:
- DT-041 A1: "with the source language field before the target one";
- DT-004 A5: "finding the source field before the target field in the form".

A `row-reverse` layout passes both. Assert the bounding-box x of the two fields in DT-041's browser test.

### U17. Minor. The INDEX has drifted

- **A stale citation.** HR-1 cites "DT-005 A1, A3". A3 is now the MCP adapter run; the record content line is A4.
- **Waves.** Wave 7 should contain DT-063, and wave 8 DT-077; INDEX puts them one wave later.
- **Working arrangement.** INDEX line 3, "Each ticket is one branch and one pull request", describes how the work is organised, which journal items 38 and 40 keep out of public files.

### U18. Minor. Rulings that sit in Context only, and an unverified assumption

- **English only** is DT-001 Context, with no check. Add "no Cyrillic outside fixtures, samples and the prototype's sample text" to `check:product`.
- **Research in the repository** ("the research must live in the project", translated from Ukrainian). Only the runs behind records enter it, under `tools/probes/`. No ticket brings the research reports with their sources into the repository (translation service, PDF, YouTube, upload safety, stack, branding, stack depth).
- **The queue option off.** "The workspace was generated without a queue" is stated but no line checks it (for example `check:product` rejecting `bullmq` and `redis`).
- **Prisma 7 is assumed.** DT-001 assumes the workspace arrives with Prisma 7. The journal's last record of the starter upgrade says "Prisma 5.22 ... not updated" (translated from Ukrainian). If it arrives below 7, nobody owns the major upgrade (driver adapter, `prisma.config.ts`). Add a precondition: DT-001 stops and reports if the major is below 7.

### U19. Minor. DT-048 ties history and tokens to the glossary

DT-048 depends on DT-026. Cutting the glossary therefore cuts the paginated history and the tokens page that explains MCP, both separate rulings. Split the glossary field into its own small ticket.

### U20. Minor. Documentation skeleton

- DT-094 (the owner's documentation standard) is in the second list without an owner's ruling placing it there.
- DT-001 "removes the rest" of the generated `memory/` and `docs/` content without owning those paths.
- If DT-094 is cut, `AGENTS.md` routes to documents nobody writes.

## The four placements the architect made

| Item | Judgement |
| --- | --- |
| DT-048 moved to the second list | The placement is right for the glossary field (ruling 42). The coupling is wrong (U19). |
| DT-099 A4 lets quoted marker names pass | A hand-judged exception to a ruling with no exception. Make it mechanical (U12). |
| "Starter" wording in the tickets | Against the coordinator's ruling: tickets may say "the workspace this project began from already ships and wires this option" and nothing more. List below. |
| DT-076 and DT-078 in the first list by dependency | Acceptable. DT-041 must take every element from the package (ruling), and the intake must read plan limits (ruling). Cost: one more image in the first list's compose stack, and a chain DT-043 → DT-078 → DT-045 of the same length as the critical path. The Storybook service itself (DT-076 A1, A5) could stay in the second group if time is short. |

Sentences that say more than the permitted form:
- **DT-001:**
  - "from the author's own starter after that starter had been brought to the current major versions";
  - "this repository knows nothing about the starter";
  - "that describe the starter";
  - A8's starter clause and the foreign-content list (U1).
- **DT-002:** "That an option came with the starter is no reason for it on its own", which is the rule and acceptable. "A record may weigh the work of replacing a part that already ships and is wired" goes further (U9).
- **DT-005:**
  - "the one the starter ships and wires";
  - "The starter ships and wires Fastify, so replacing it ...";
  - "a choice that came with the starter".
- **DT-006:** "generated from a starter that had first been brought up from one or two major versions behind".
- **DT-009:** "the one the starter ships and wires" (twice), "as the starter ships", "the runner the starter gives it", "the starter ships and wires Jest ...", and "the one the starter ships" in its open question.
- **DT-020:** "the one the starter ships and wires".
- **DT-037:** "the two that came with the starter", "both came with the starter", "a starter choice".
- **DT-043:** "come from the starter the repository was generated from", "The starter's account code has passwords and opaque sessions".
- **DT-055:** "as the starter ships it".
- **INDEX line 21:** "the author's own starter".

## The rulings

| Ruling | In acceptance | Line |
| --- | --- | --- |
| NestJS on Fastify | yes | DT-005 A4 "shall name Fastify as chosen"; DT-055 A5 on Fastify |
| Prisma, latest | yes | DT-009 A2 "name Prisma as chosen with its version"; DT-020 A4, A8 |
| Jest | narrowed | DT-009 A3 Jest for API, worker and packages; web runner unnamed (U10) |
| TypeScript 6.0.x | yes | DT-009 A7 |
| pg-boss added by the project, queue option off | context only | DT-021 Context; no check (U18) |
| ADRs: asked, not measured, decision, never equivalent | narrowed | DT-002 A2 wording rule; prescribed decisions evade it (U9) |
| Always the system glossary or the account's own | narrowed | DT-026 A2, A3; second list with the cut form "No glossary" (U7) |
| Glossary changes are backlog only (add directly, change only in a copy, copy follows, admin approves) | yes | DT-084 A1–A6, DT-092 A1–A3, deferred. DT-084 adds an unstated condition: "the copy becomes part of the account's one glossary" |
| Limits are plan values, in Settings | yes | DT-078 A1–A6, DT-079 A1, A3; label wrong (U11) |
| Inert upgrade button on Settings and the main screen | yes | DT-079 A2 |
| Purchase page and subscription backlog only | yes | DT-085, DT-086 deferred |
| Administrator application as its own service, sign-in by role, one screen | yes, with holes | DT-077 A1–A6; U4, U5 |
| Further admin sections backlog only, blocked by the market investigation | yes | DT-087–091 `depends_on` DT-083 |
| Storybook as its own service; both apps take every element from one package; prototype only a donor | narrowed | DT-076 A1–A5, DT-041 A6; the full check has no owner (U6) |
| Source left, target right | narrowed | DT-041 A1, DT-004 A5 test order, not side (U16) |
| History paginated | yes | DT-040 A8, DT-048 A1 |
| Tokens page explains MCP | yes | DT-048 A2, DT-069 A3 |
| Improvement visible on result and job screens | yes, PDF undefined | DT-080 A6, DT-041 A2, A4, DT-004 A3, A5 (U8) |
| Mobile layout backlog only | yes | DT-093 |
| Documentation skeleton per the owner's standard | yes, placed second | DT-094 A1–A6 (U20) |
| Research in the repository | missing for reports | probes only (U18) |
| Everything in English | missing | DT-001 Context only (U18) |
| No reference to the starter beyond one sentence in DECISIONS.md | contradicted | DT-001 A8, DT-099 A6 vs PROMPTS.md, ADR text, DECISIONS.md (U1) |
| Order of the second group | yes | INDEX second list: DT-077, 079, then 011/032, 026/048 |
| DT-099: no marker left, documents verified true, no other projects | narrowed | DT-099 A4 (U12), A6 (U1) |
| Root files exist with markers | yes | DT-007 A6, DT-070, DT-071 A8 |

## Answers that are not findings

**The stack sweep (question 2).** No hit for Drizzle, Express, multer, Vitest, `skipLibCheck`, BullMQ, Redis or TypeScript 7 outside the ADR comparison text and its reasons (DT-002, 005, 009, 021). No in-app `migrate()`. Every integration test plan now says Jest. `packages/db/src/schema` survives only in DT-020's must_not_touch history; it is now `prisma/schema`.

**Interface and plan tickets (question 3).**
- **The no-local-elements check** (DT-076 A2) cannot be satisfied vacuously: it is fixture-tested, with a mutation that goes red. It covers only files under `apps/web` and `apps/admin`.
- **Storybook in compose.** It starts with `docker compose up --build`, so the reviewer runs no extra build step.
- **The inventory check** has a reader (the build's story index) and fails on a missing state with `--ticket`. Its full run has no owner (U6).
- **Plan limits** have one reader (`limitsFor`) with no per-process cache (DT-078 A3 mutation).
- **Kill and restart.** Plan rows and administrator sessions are durable, and the health view restarts empty (U4).

**Renumbered lines (question 6).** By script I listed every A-line whose text changed by more than 40 %, then every citation of those lines elsewhere.
- All citations of DT-080 A6 (DT-040, 041, 044) mean the new improvement-record line.
- The DT-004 and DT-099 renumbering left INDEX rows EV-5b (A3), EV-5c (A4), HR-9 and EV-4 (A4) with the same meaning.
- The kill trace cites DT-080 A7, which is unchanged.
- The only wrong citation is HR-1 → DT-005 A3 (U17).

**DT-099 (question 7).**
- A1–A3 and A7 stand.
- "Every statement verified" is checkable: A4 extracts every command block, number and address and requires a row for each.
- A5's path grep excludes `docs/backlog`, and A6's sentence review covers all tracked files, which includes the backlog and any research folder.
- The publish gate is intact: A8 requires `Verdict: ready` plus the repository name typed back, with the `gh repo edit` line unchanged.
- The ways to pass vacuously are U12 and the frozen PROMPTS.md text (U1), which makes A6 unpassable rather than vacuous.

**The graph (question 8).**
- 80 scheduled tickets; no dependency on an unknown or deferred ticket.
- The critical path is 14 tickets, as INDEX states: DT-001 → 020 → 018 → 021 → 029 → 024 → 038 → 039 → 065 → 061 → 071 → 070 → 098 → 099.
- The first list of 62 is exactly the dependency closure of the brief rows plus DT-067, 098 and 099. With the "Runs after" edges the closure is all 80.
- The second list has 15 tickets, in the journal's order.
- No ownership overlap between tickets that can run in parallel; the two prefix matches the script reported are not overlaps.
- Waves differ from INDEX only for DT-063 and DT-077 (U17).

**Hygiene (question 9).** 96 files.
- No dashes, "Owner decision", model names, the task tracker, names of other projects, a local folder or Cyrillic outside the probe-quoted garbage string in DT-014 and DT-028.
- "Claude" is always "Claude Code". `maxml` appears only in DT-099 A8. `/home/` appears only inside greps.
- "reviewer" means the brief's reviewer. "approve" means glossary approvals.
- The one sentence about how the work is organised is INDEX line 3 (U17).
- Deferred tickets are `proposed`/P3 with "(deferred)" in the title, as INDEX defines. DT-025 lacks the "Deferred: not scheduled" sentence in its Goal.

## Checked and found sound

- **DT-020:**
  - A3: `SECURITY DEFINER` transition function, no UPDATE on `jobs.state` for `app`, with a real mutation;
  - A4: `uniqueViolation` over P2002 and P2010, tested both ways;
  - A6: the role without DDL;
  - A8: the order refusal.
- **DT-021:** A5 explicit timeout with a 6-second case; A6 migration equals the construction plan.
- **DT-057:** the in-fence and out-of-fence lists with A8 holding both; the bridge budget relations, which close my round-3 T1.
- **DT-055:** A5 file-name rule moved into our own code for Fastify, with a mutation.
- **DT-043:** A4 reads the role per call.
- **DT-004:** A4 snapshot, which closes round-3 T7.
- **DT-040:** A8 cursor paging, with a mutation against offset paging.
- **DT-048:** A2 tokens text tied to `docs/mcp.md`.
- **DT-070 and DT-071:** the marker and nine-correction handling, apart from U1.
- **DT-084, 085–093:** recorded as deferred, with dependencies on DT-083 where the ruling requires it.

## Not read

- Full text of DT-002, 005, 006, 007, 009, 037, 053 and 063: changed paragraphs only.
- Unchanged tickets.
- `research/12-stack-depth`.
- The generated workspace itself: it is not in this repository, so the claims about what it ships (Prisma major, web test runner, Tailwind, Storybook location) are unverified by me.

## What must be fixed when

Not safe to start at wave 1 as it stands.

**Before the first ticket:**
- **U1.** Edit PROMPTS.md and DECISIONS.md and the ADR wording before DT-007 freezes the first fragment.
- **U3.** Put the deadlines module in place before DT-020 and DT-021 need it.
- **U6.** Fix DT-046 A3's Storybook ordering (wave 2) and DT-076's ownership.
- **U10.** Name the web test runner, which DT-001 fixes.
- **U17, U18 (Prisma precondition).** Cheap edits that a session unable to ask would otherwise trip on.

**Before the owning ticket starts:**
- U2 before DT-021 and DT-024.
- U7's owner decision before DT-026, and the DT-026 split before the first list closes.
- U4 and U5 before DT-077.
- U8 before DT-080.
- U9 before DT-005 and DT-009.
- U11 and U13 before DT-078.

**Inside the owning ticket:** U12 (DT-099), U14 (DT-020 and DT-021), U15 (DT-076), U16 (DT-041), U19 (DT-048) and U20 (DT-001 and DT-094).
