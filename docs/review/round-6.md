Names of unrelated projects and local paths are replaced with neutral phrases.

# Backlog review, round 6

Scope: `docs/backlog` at f229960 (the round-5 fix pass, 42 files against 57b16ac), the root PROMPTS.md and `.env.example` at the same commit, round-5.md, and the research material in the research folder where a ticket moves it in. The question was what the round-5 fixes moved or broke. The waves, the first list, the overlapping `owns` and the unowned `docs/` paths come from a script I ran on the front matter, not from INDEX.

## Verdict

**Wave 1 is not safe to start as written.** Three things in DT-001 make an implementer stop and ask, or make a wave-2 ticket fail through no fault of its own. Each is a short text fix. DT-002 can start once W4, W5 and W7 are settled, because DT-002 owns the gate they change.

**Wave 2 is not safe to start until six more text fixes are made.** Two wave-2 tickets fail a check of another wave-2 ticket that neither can edit (W6, W4). One wave-2 module ships a deadline table that fails legal inputs (W8). One wave-2 test plan cannot be followed (W9).

Of the 17 round-5 findings: 7 are closed clean (V5, V8, V13, V15, V16, V17, and V1 apart from a one-line ordering note). 9 are closed but moved the defect (V2, V3, V4, V6, V7, V9, V10, V11, V14). V12 is not closed. That is the same relocation rate as the earlier rounds. The new cross-ticket contracts of this pass are where most of the moved defects now sit: the gate, the pending rule, the deadlines and the glossary port.

**Must change before wave 1 (DT-001, DT-002):**
- **W1.** State how PostgreSQL and the two database roles get credentials when there is no `.env` and no default password is allowed.
- **W2.** Name in DT-001 the submodules it registers.
- **W3.** Ship the migrator fragment as a placeholder one-shot service that the API depends on, or hand `compose/api.yml` to DT-020.
- **W4, W5, W7.** The DT-002 gate rules: one definition of where Cyrillic text may live, a machine-path rule that does not hit container paths, and a history mode that cannot pass vacuously on a shallow clone. The owner also has to put the deny list file in place before wave 2.

**Before wave 2:**
- **W6.** Scope DT-020's error-code check so it does not read DT-009's probe.
- **W8.** The job deadline of a text job must grow with its size, or the text ceiling must come down.
- **W9.** Make DT-095 A2's relation list testable.
- **W12.** Give `AGENTS.md` routing an owner after DT-001.
- **W13.** Make the decision fragment mandatory, since four checks use it as the "landed" signal.
- **W18.** Give review rounds written after DT-002 an owner.
- The wave-2 items of W19 (DT-003, DT-012, DT-046, DT-094, DT-095).

**Before the owning ticket:**
- W10 before DT-061.
- W11 before DT-057 (and the port signature before DT-080).
- W14 before DT-057.
- W15 before DT-054.
- W16 before DT-076.
- W17 before DT-078.
- The remaining W19 items before DT-030, DT-041, DT-061 and DT-080.

**Inside the ticket:** the residual notes in the V table.

## Findings, most severe first

### W1. Blocker for DT-001. The stack must start with no `.env` and no default password, and no ticket says how the database gets a password

- **The lines.** DT-001 A1 (DT-001:43) forbids "a default password … in the tree". A2 (DT-001:45) requires `docker compose up --build --wait` to reach healthy "with no `.env` file present". `.env.example` lists only `OPENAI_API_KEY` and says "Every other setting has a default".
- **The conflict.** The PostgreSQL image refuses to start without `POSTGRES_PASSWORD` (or trust authentication). DT-020 then adds two roles, `migrator` and `app`, that need credentials too. DT-001 and DT-020 say nothing about where those credentials come from. The DT-001 implementer has to pick between breaking A1 and breaking A2, or ask.
- **Fix.** Decide and write it into DT-001 Context and A2. Two workable options:
  - a one-shot `secrets-init` service generates random passwords into a named volume, and PostgreSQL, the migrator, the API and the worker read them through `*_FILE` variables;
  - trust authentication on an internal network with no published database port, stated as a decision with its exposure.

  Add an A1 case: the secret scan finds no password literal in any compose fragment.

### W2. Blocker for DT-001. DT-001 must register submodules that it never names

- **What other tickets assume.** DT-003 Context ("The submodule entry itself is registered by DT-001") and DT-030:27 ("The submodule is registered by DT-001 in `.gitmodules`") both rely on DT-001. DT-001 owns `.gitmodules`, and DT-003 and DT-030 have it in must_not_touch.
- **What DT-001 says.** Only "there will be several". It gives no path, no URL and no tag. A8's "no remote, submodule … outside the declared ones" does not say where they are declared.
- **What else depends on it.** The plain-clone test of A3 means something only if a submodule exists.
- **Fix.**
  - List them in DT-001: `vendor/pdf-engine` (the source tag of ADR 0023, pdf2zh-next 2.10.2) and `tools/archify` (a release tag).
  - Keep the list in a file DT-001 owns, for example `tools/submodules/declared.json`, which A8 reads.
  - State that DT-003 and DT-030 later move only the gitlink.

### W3. Blocker for DT-020, rooted in DT-001 (V7 moved). The `one-shot` label needs an edit to `compose/api.yml`, which no later ticket owns

- **The rule.** DT-001 A6 (DT-001:31, :53) accepts `one-shot` only for "a dependency of the API with the condition that it completed successfully". DT-020 A1 (DT-020:39) labels the migrator `one-shot` and must pass that check.
- **Why DT-020 cannot pass.** The dependency lives in the API's service definition, `compose/api.yml`. INDEX:38 hands no API fragment to any ticket, so it stays DT-001's. Compose `include` does not let `migrate.yml` add `depends_on` to a service defined in another included file. DT-001 cannot add it ahead of time either: its migrator fragment is a "valid empty fragment" (DT-001:29), and `depends_on` on an undefined service fails `docker compose config`.
- **Fix.** DT-001 ships `compose/migrate.yml` as a placeholder one-shot service (an image that exits 0), labelled `one-shot`, and the API and the worker depend on it with `service_completed_successfully`. DT-020 takes the fragment over and replaces the command. Add that to INDEX:38.

### W4. Before wave 1, because DT-002 owns the gate (V14 moved). Two different rules say where Cyrillic text may live, and wave-2 tickets must commit Cyrillic outside both

- **Two definitions.**
  - DT-001:27 and A8 allow `fixtures`, `samples` or `seed` directories, story files, test files, the prototype, the backlog, and any discovered `sample-paths.json`.
  - DT-002's gate (DT-002:27, A4) allows only "a `samples` or `fixtures` directory". It does not know `seed`, stories, test files or `sample-paths.json`.
- **Wave-2 work both rules refuse.**
  - DT-014 A2 (DT-014:45) requires record 0023 to state "the garbage answer with the exact source lines", which is `English, Ukrainian, French..` (the two language names translated from Ukrainian) (DT-014:29). Record 0023 sits in `docs/adr/`, which is no sample path. DT-014 does not own the `docs/adr/` directory, so it cannot add a `sample-paths.json` there.
  - DT-012, DT-014 and DT-015 commit probe output, and some of that output is Ukrainian text: translations of the passages, logged answers, the unit-size outputs. A4 of DT-002 and the record tickets require "committed output". The research already holds such files in plain output directories, for example `09-pdf-probes/out/…/probe1`, `01-translation-service/experiments` and `03-youtube-transcripts/examples/out`.
- **Later, too.** DT-028 A8's detector has to match that same Cyrillic string in source code.
- **Fix.**
  - One module defines the sample paths, and both DT-001's check and DT-002's gate import it.
  - Probe output that holds target-language text goes under `tools/probes/<name>/samples/`. Say so in DT-002 Context and in DT-012, DT-014 and DT-015.
  - A record quotes non-English output by reference to the committed sample file, or with `\u` escapes.
  - DT-028's detector uses escapes.

### W5. Before wave 1, because DT-002 owns the gate. The machine-path rule matches container paths that the engine needs

- **The rule.** DT-001 A8, DT-099 A5 (`git grep -e "/home/"`) and the gate ("a home directory on Linux or macOS") refuse every `/home/`.
- **What it hits.** LibreTranslate keeps its models under `/home/libretranslate/.local`. The probe library mounts that path (`09-pdf-probes/scripts/lib.sh:60` in the research folder), and so does the upstream compose example (`…/pdf-translate/docker-compose.yml:46`). DT-014's probe scripts (wave 2) will carry it, and so will DT-028's `compose/translate-engine.yml` (wave 3). Both turn the gate and the final audit red, with no way to comply.
- **Fix.**
  - Match the author's machine paths: the home directories named in the deny list, plus the home directories of other systems, plus drive letters. Keep a small allow-list file of container users (`libretranslate`, `node`) that the gate and DT-099 A5 share.
  - Add a fixture case for each.

### W6. Blocker between two wave-2 tickets (V11 moved). DT-020's error-code check reads DT-009's probe, which compares `P2002`

- **The check.** DT-020:27 and A4 say the check "reads every source file of the workspace", outside `packages/db`, and fails on a library code literal.
- **The probe.** DT-009 A2 commits the data-access probe to `tools/probes/data-access/`. The probe compares `e.code === 'P2002'` (`10-data-probes/b-orm/prisma/src/probe.ts:100` in the research folder), because that comparison is what the probe measures.
- **Why it blocks.** Both tickets are in wave 2. Whichever lands second makes CI red, and neither may edit the other's files. DT-020's own fixture, `tools/db-errors/fixtures/outside-package/`, is also "a source file outside the package" on the tree, so A4's "exits 0 on the tree" needs an exclusion the ticket does not state.
- **Fix.** Scope the check to `apps/**` and `packages/**` except `packages/db`. Exclude `tools/probes/**` and the check's own fixtures by name. Add a probe-shaped fixture that passes.

### W7. Before wave 1, because DT-002 owns the gate (V4 moved). The history gate can pass without reading history, and once a bad line is in, nothing can be done short of a rewrite

- **Vacuous in CI.** DT-002 A4 runs `entry-gate.mjs --history` over `git log -p --all` in CI, through the product check. DT-008 does not ask for a full-depth checkout: no ticket mentions `fetch-depth` or a shallow clone. A default CI checkout has one commit, so the history mode sees no removed line and passes vacuously. The same holds for DT-001 A8's `git log --diff-filter=A`.
- **Nothing enforces the gate before a commit.** DT-002 Context says that every ticket that brings material in runs the gate before committing. None of the moving tickets (DT-005, 009, 011, 012, 013, 014, 015, 016, 019, 037, 046) has an acceptance line for it, and there is no hook. Once a line is in any ref, `--history` is red forever, and the only remedy is a history rewrite, which no ticket owns.
- **Where the deny list lives.** The gate "refuses to pass files in without" the deny list. No ticket says where the list lives, and it does not exist yet. The first wave-2 executor will stop on it.
- **Fix.**
  - The gate exits non-zero on a shallow repository (`git rev-parse --is-shallow-repository`), and DT-008 checks out the full history.
  - DT-002 adds a `--staged` mode and a pre-commit hook.
  - Each moving ticket gets one line: "`node tools/adr/entry-gate.mjs <its paths>` exits 0 before the commit that adds them".
  - The owner creates the deny list file before wave 2, and its path is written into `AGENTS.md`.

### W8. Before wave 2 (DT-095), found by recomputing the table. A text file the free plan accepts cannot finish inside its job deadline

- **The numbers.**
  - The free plan accepts 5 MiB text files (DT-078:21), the text file ceiling (DT-095:41).
  - DT-095's own rule sizes that file at 52,429 units (100 bytes per unit) and gives `prepare` a handler deadline of 2,750 s (DT-095:61).
  - The job deadline of any job that is no PDF is a fixed 3,600 s (DT-095:42).
  - That leaves 850 s for about 52,000 engine calls, which is about 62 calls a second.
  - The reaper of DT-057 A5 then fails the job with `job_deadline_exceeded`.
- **Why the check misses it.** The relation that should catch this (DT-095:72, "for the text file ceiling, the `prepare` handler deadline is no longer than the job deadline") passes at 2,750 ≤ 3,600.
- **Who would see it.** A reviewer who uploads a large text file (HT-6, "huge file") sees a job the service accepted and then failed.
- **Fix.**
  - Make the job deadline of a text or subtitle job a function of its size, as for a PDF: `prepare` deadline + units × per-unit allowance ÷ worker concurrency + job overhead. Alternatively, lower the text ceiling to what 3,600 s holds.
  - Change the relation to compare that sum.
  - DT-045 A6 stores the value.
  - DT-061 A4 runs one full job at the ceiling, not only `prepare`.

### W9. Before wave 2 (V12 not closed, moved). DT-095 A2 still lists relations that cannot be violated alone

- **The replacement relation.** V12's relation was replaced by "the improvement budget … is positive" (DT-095:72). That is implied by the next relation, "one model call fits in the improvement budget": the model call is positive, because A4 refuses zero and negative durations. Making the budget ≤ 0 always breaks both.
- **Three more of the same kind.** These relations are true for every set of positive base values, because the right side is the left side plus a positive amount:
  - run deadline < `pdf-run` handler deadline < job deadline;
  - bridge deadline < translator timeout.
- **Why the test plan cannot be followed.** It requires each relation to be violated alone, with a count assertion (DT-095:90).
- **One more contradiction.** DT-095's Must not says "Know a queue item kind", while its table and `assertDeadlines` key handler deadlines by kind name (`prepare`, `unit`, `pdf-run`, …).
- **Fix.**
  - Drop "budget positive". The third A2 mutation already pins its effect through "model call fits".
  - State that A2's cases call `assertDeadlines` with raw values that bypass the loader of A4, so a zero verification allowance or bridge margin can violate the other three.
  - Reword the Must not as "takes the registered kinds as an argument and holds a deadline per named kind".

### W10. Before DT-061 (admission checked). The measured values have no ticket that writes them in

- **Two contradictory statements.**
  - DT-095:110 says DT-061 A4 "replaces" the per-page and per-row allowances.
  - DT-061:23 says "This ticket measures and records; the owning tickets change their files".
- **Why neither works.** The owning tickets of those files are DT-095 (wave 2) and DT-030 (wave 3, its 4 GiB memory default, DT-030:80). Both are done six or more waves earlier and are not reopened. DT-061 owns only `tools/load/**` and `docs/evidence/load/**`. DT-095 A1 pins the literal table in its test.
- **Result.** The shipped values stay unmeasured. This is the "record written and never read" class.
- **The count is wrong too.** DT-095:110 says "three base values have no measurement". Most do not, among them the engine and provider timeouts, the claim lease, the job overhead and bytes per unit.
- **Fix.**
  - DT-061 takes over the base-value table and its A1 test file. That is a takeover: DT-061 reaches DT-095 through its dependencies. Add it to INDEX.
  - Or the module reads `packages/config/src/deadlines/measured.json`, owned by DT-061, and A1 compares against that file.
  - Treat the memory limit in `compose/pdf-engine.yml` the same way.
  - Mark every base value as `measured (where)` or `assumed`.

### W11. Before DT-057 (V6 moved). New writes of this pass are on neither of DT-057's fence lists, and the glossary port cannot write inside the fence

- **The lists are closed to later tickets.** DT-057 A8 fails "a write to a table on neither list" (DT-057:93). It owns the lists, lands in wave 5, and its Must not forbids adding a table (DT-057:119).
- **New writes of this pass on neither list:**
  - the improvement record (DT-080, wave 7, "written inside the fenced write");
  - `jobs.improved_blocks` (DT-080 A3);
  - the glossary replacements of both passes (DT-096 A6, A8, wave 8);
  - `jobs.deadline_at`, written by `narrowJobDeadline` inside the verdict write (DT-054 A2, wave 7).
- **The port has no transaction.** `correct(jobId, text)` (DT-080:33) takes no `FencedTx`, so the replacements of the second pass cannot join the job's list inside the fence. Either they are written outside the fence, which DT-057 A8 forbids, or they are not stored, which breaks DT-096 A8's "with the replacements of that pass added to the job's list".
- **Fix.**
  - Each domain declares its fenced tables in a discovered file that the check reads, or DT-057's list names these tables now.
  - The port becomes `correct(tx: FencedTx, jobId, text)` and returns the replacements for the caller's fenced write.

### W12. Before wave 2 (DT-094). `AGENTS.md` can never route to the documents DT-094 creates

- **Who may edit it.** DT-094:36 requires that `AGENTS.md` "links to it in `docs/README.md`". DT-094 has `AGENTS.md` in must_not_touch. DT-001 (wave 1) may route only "to the documents … that exist" (DT-001 A8), and `docs/README.md`, `memory/`, `CONTRACTS.md` and the runbook do not exist then. No later ticket owns `AGENTS.md`.
- **What is checked.** DT-094 A5 only checks that the table is not copied, never that the link exists.
- **Fix.**
  - DT-094 takes over the routing section of `AGENTS.md`. Add it to the INDEX takeover table.
  - Add an A-line that `AGENTS.md` links to `docs/README.md` and that every routed path resolves.

### W13. Before wave 2 (V3 moved). The pending rule depends on a file the backlog says is optional

- **The rule.** README:34 and INDEX:61 decide "landed" by the presence of `docs/decisions/DT-NNN.md`. Four checks use that signal: DT-094 A4 and A5, DT-076 A2, DT-078 A2.
- **Why the signal is unreliable.** DT-007:88 sets the default "a ticket with nothing to record" adds no fragment. DT-071:82 lets a ticket write `DT-NNN-<anything>.md` in place of `DT-NNN.md`. A landed ticket without exactly that file stays pending forever, which is a silent no-op. For example, the README would never be judged (DT-094 A5), or a missing enforcer would never fail (DT-078 A2).
- **Fix.**
  - Every ticket writes `docs/decisions/DT-NNN.md`, even if the file only says that nothing was decided. Flip DT-007's default, and let DT-071 check it for every ticket.
  - DT-098 runs the four checks in a mode that allows no pending entry for a first-list ticket, as DT-076 `--final` does.

### W14. Before DT-057 (V10 moved). The job deadline reaper cannot stop a handler in another process

- **The claim.** DT-057:47 says "a handler still running for it is cancelled through its signal".
- **Why it cannot.** The reaper runs in one worker process, and the handler may run in another. The fence checks the queue attempt, not the job state, so that handler keeps committing writes, calling the engine and the provider, and running a PDF child for up to 6,420 s after its job failed.
- **What the test misses.** A5's test (DT-057:65) asserts only that the job is failed.
- **Call sites without a signal.** DT-021 says the handler passes its signal "to the engine, the provider, a child run". DT-022 and DT-068 accept one. DT-028 (engine adapter) and DT-059 (runner) have no signal anywhere.
- **Fix.**
  - The heartbeat of each held item reads its job's state and raises the handler's signal when the job is terminal.
  - A5's test asserts that the live handler ends within one supervision interval and that no ledger row is written after the failure.
  - DT-028 and DT-059 accept an abort signal.

### W15. Before DT-054. `narrowJobDeadline` can refuse a correct narrowing and loop the verdict write

- **What is unspecified.** DT-020 A2 says the function "refuse[s] a later moment" but not whether it throws. DT-054 A2 lowers `deadline_at` to "the job deadline the deadlines module gives for that count" but does not say from which moment that is counted.
- **The failure.** If it is counted from now, consider a 390-page PDF whose inspection took more than about 150 s. Its value is later than the accepted moment plus 13,140 s, so the function refuses. That refusal rolls back the fenced verdict write, the item is delivered again, and the cycle repeats until the delivery cap fails a valid upload.
- **Fix.**
  - Define the narrowed value as `jobs.created_at + jobDeadline(pages)`.
  - Make `narrowJobDeadline` store `min(stored, given)` without throwing, or document the throw and the caller's formula.
  - Add a case one page under the limit after a slow inspection.

### W16. Before DT-076 and DT-041 (V3.3 moved). "No styling configuration in an application" breaks Next.js with a utility framework

- **The rule.** DT-076:25 and A2 fail an application that "holds … a styling configuration". DT-046 A1 moves the configuration into the package.
- **Why Next.js cannot comply.** Next.js reads the PostCSS configuration only from the application's own directory. With Tailwind, which the generated Next.js workspace ships by default, `apps/web` needs a `postcss.config.*`.
- **Fix.** Allow a one-line PostCSS configuration in the application that re-exports the package's configuration, and add a passing fixture for it.

### W17. Before DT-078 (V3.4 moved). DT-078's own route fails DT-078's own check

- **The conflict.** A2 says "no file without the marker shall import either reader". A5's route `GET /account/settings` returns "the four limits as `limitsFor` returns them", so it imports `limitsFor` with no marker. A route that is no enforcer cannot honestly carry the marker. Context:27 says `limitsFor` has "four callers, all part of intake", which the route contradicts.
- **The start-up hooks.** The hooks of A4 must read every plan, not one account's, so they cannot use `limitsFor` either. The claim that `limitsFor` is "the only reader of plan rows" is therefore false, and no check enforces it.
- **Fix.**
  - Add a display reader (for example `planOf(accountId)`) and a hook reader (`allPlans()`), each allowed by name in the check with a fixture.
  - Or list the non-enforcing importers in the check with a test.

### W18. Before wave 2 (V4 moved). Review rounds written after DT-002 has no owner

- **The ownership.** DT-002 owns `docs/review/**`, and A4 requires "every review round". DT-002 lands in wave 1. This round and every later one, including code reviews, is written after that, and no ticket may add it.
- **The check.** "Every" is not checkable, because no list of rounds exists.
- **Fix.**
  - Hand `docs/review/` to DT-071, the ticket that completes PROMPTS.md, which cites the rounds, or state a takeover.
  - Name the rounds in a list that the research index reads.

### W19. Smaller items an implementer will trip on

**Wave 2:**
- **DT-003 A4** (DT-003:33): the consistency check compares diagrams with states, tables and services that do not exist until DT-020, DT-045 and DT-050. The ticket has no pending rule, so A4 is red or vacuous in wave 2.
- **DT-046 A4** (DT-046:35): "or an application file" judges DT-001's generated web stylesheet, which holds raw colours. Scope the line to `packages/ui` until DT-041, or apply the pending rule.
- **DT-012 A2** (DT-012:31): "the pinned engine … same digest as the stack". The stack digest comes from DT-028 (wave 3), which is no dependency. Give the digest from DT-014:27.
- **DT-094.**
  - The documents check of DT-001 A8 fails if any commit adds `memory/` before the commit that adds `DT-094.md`. Say in DT-094 that the fragment comes first or in the same commit.
  - A6's "the volumes of the file store and the quarantine" have no repository path. Say what `.aiignore` lists for a named volume.
- **DT-095.** Its Must not contradicts its table (see W9).

**Later:**
- **DT-030 A7** puts its test in `tools/submodules/preflight.spec.mjs`, which belongs to DT-001.
- **DT-041** (DT-041:65): the result fixture "holds one form of the seeded system glossary". That fixture is exported by DT-080 (wave 7) and must carry a form of DT-096's seed (wave 8). DT-041 does not own it. Let DT-096 export the fixture, or DT-041 its own.
- **DT-061 A4**'s mutation ("a fixed deadline of 120 seconds") goes red only if a 5 MiB `prepare` takes longer than 120 s, which nothing guarantees. Use a mutation that is red by construction. One example: record a deadline other than the module's function value.
- **DT-080 A6**'s second mutation (the upsert outside the fence) goes red only if the upsert runs before the refused fenced write. State that order.
- **DT-096 A6.**
  - The stated fix for an engine change, "a new sample", has no owner once DT-096 is done.
  - The real engine needs its language models, and CI blocks the network (DT-008). Say where the sample command runs.

## Round-5 findings V1 to V17

| # | Ruling | Where it stands |
|---|---|---|
| V1 | Closed | The backlog and the assessment are exempt, "before DT-094" is defined, and the unmutated tree is a stated case (DT-001:57, :79). Note: DT-094 must commit its fragment first (W19). |
| V2 | Closed, moved slightly | The standard was redefined rather than the text rewritten: the allowed level is calibrated by the root files, and model routing is allowed (DT-099 A6, INDEX:21, DT-071 Must not). "As they stand" and "today" pin no baseline. Point it at `docs/prompts/000-initial.md` and `docs/decisions/000-initial.md`. |
| V3 | Closed, moved | The pending rule (README:34), contract fragments owned by every boundary ticket (checked: all 8 own theirs), the generated-files list (INDEX:59) and enforcer markers are all in place. The defect moved: the pending signal is optional (W13), PostCSS (W16), the settings route (W17), and DT-003 and DT-046 not covered (W19). |
| V4 | Closed, moved | Gate, history mode, DT-099 A5 over all refs, review rounds owned. Moved: two Cyrillic rules (W4), `/home/` on container paths (W5), shallow CI and no pre-commit step (W7), later rounds (W18). |
| V5 | Closed | `GET /glossary/system`, `GET /jobs/:id/glossary`, both start-up hooks owned, the duplicate removed, and DT-026 adds through the registry. |
| V6 | Closed, moved | Seed of at least 20 terms, a real-engine sample, DT-098 A2, port with `glossary_unavailable`, correction after improvement, DT-041 A4, INDEX "project ruling". Moved: the port has no `FencedTx` and its writes are on neither list (W11); fixture ownership (W19). |
| V7 | Closed, moved | Grammar in DT-001 A6, compose-check clauses in DT-020, 028, 030, 032, 052, 054, 057, 076, 077, volume-only fragments, worker via `check:worker` (DT-063 A7). Moved: the `one-shot` rule needs `compose/api.yml` (W3). |
| V8 | Closed | `seedPlan`, the `load` and `recovery` plans, refusals counted, a `free-plan-limit` scenario, and door cases in DT-040, 042 and 032. |
| V9 | Closed | A hook before the block-result write, and a statement of uniqueness per (job, block). Residual: mutation order (W19). Verified in the text, not taken from the author's attribution. |
| V10 | Closed, moved | DT-057 A3 and A5 enforce, `prepare` is a function of size, and DT-061 A4 compares. Moved: the text job deadline (W8), cross-process cancel (W14), narrowing (W15), no owner for measured values (W10). |
| V11 | Closed, moved | A product check replaces the lint rule, and `P2024` is replaced by the provoked error. Moved: it reads DT-009's probe (W6). |
| V12 | **Not closed** | Replaced by "budget positive", which is implied by "model call fits" and cannot be violated alone. Three more relations hold by construction (W9). |
| V13 | Closed | Page size 20, "121 to 137 of 138", and the `sessionStorage` mutation. Verified in the text. |
| V14 | Closed, moved | Conventions plus a discovered `sample-paths.json`. Moved: the gate's own Cyrillic rule, and record 0023 (W4). |
| V15 | Closed | The takeover rule is written (README:32, INDEX:29–57). DT-069 has its own script and its own draft. DT-071 depends on DT-076. DT-026 depends on DT-031. DT-070 runs after DT-048 and DT-097. The script found no overlapping `owns` between tickets without a dependency. |
| V16 | Closed | 401 in DT-053 A6 and DT-063 A4, DT-041:22 status removed, DT-065 cites DT-095, slug renamed, fixtures built at run time (DT-007, DT-071). Verified in the text. |
| V17 | Closed | DT-001 A4 prints the runner per project and allows no queue library but pg-boss. |

## Cross-ticket contracts of this pass, end to end

- **`jobs.deadline_at` and `narrowJobDeadline`** (DT-020, 045, 054, 057). The column, the not-null constraint, the intake value, the narrowing and the reaper read are consistent. The defects are the text job value (W8), the narrowing semantics (W15), the cross-process cancel (W14), and the `jobs` write that is on neither fence list (W11).
- **Abort signal and terminal-job skip** (DT-021 A7). The skip is done by the runtime and tested. The signal does not reach the engine or the runner (W14).
- **The `prepare` deadline as a function of size** (DT-095, DT-061 A4). The numbers recompute: 130 s for 20 kB, 2,750 s for 5 MiB, 130 s for a PDF, and every other derived value matches. The kB/KiB reading does not change the 20 kB row at 100 bytes per unit. The defects: the job deadline does not follow (W8), the measurement has no owner (W10), and DT-061's mutation is weak (W19).
- **Plan limit marker and `limitRefusal`** (DT-045, 054, 055, 078). Every enforcer line names both. The defects: the settings route and the hooks (W17), and the pending signal (W13).
- **Glossary port, order correction, improvement, correction** (DT-080, DT-096), and the two routes. Consistent between the two tickets, and DT-041, DT-097, DT-098 and DT-026 read the routes. The defect: the fence (W11).
- **Contract fragments `docs/contracts/<boundary>.md`.** All eight boundary tickets own their fragment, depend on DT-094, and have a `contracts.mjs --check` line. Clean.
- **"Pending until `docs/decisions/DT-NNN.md` exists".** Applied in DT-094 A4 and A5, DT-076 A2 and DT-078 A2, each with a mutation. The signal is optional (W13). DT-003 A4, DT-046 A4 and DT-020's check need the rule and do not use it.
- **Entry gate.** W4, W5, W7, W18.
- **`health.probe` grammar.** The form is checked from wave 1, and DT-063 lists every owner. The `one-shot` clause is unownable (W3). DT-074's override fragment is not mentioned; that is harmless if it only replaces an image.

## Graph, recomputed from front matter

- **Waves on `depends_on` alone** equal INDEX except DT-063 (7) and DT-077 (8). INDEX places them in 8 and 9 through the "Runs after" edge DT-063 → DT-052, as it states.
- **Cycles:** none.
- **First list:** the requirement-table owners plus DT-067, 098 and 099, closed under `depends_on`, give exactly the 65 INDEX lists. DT-096 is now also reached through DT-041.
- **Overlapping `owns` between tickets without a dependency:** none. Only false positives on different `*_<domain>` migration globs.
- **Unowned `docs/` files mentioned in tickets:** none.
- **Reads of later or non-dependency work:**
  - DT-012 reads the engine digest of DT-028 (W19);
  - DT-041 reads a fixture of DT-080 that holds a form from DT-096 (W19);
  - DT-020's check reads DT-009's probe (W6);
  - DT-030 A7 writes into DT-001's test file (W19);
  - DT-061 is expected to change files of DT-095 and DT-030 (W10).

## The author's admissions

- **Attributions for V9, V13 and V16 made from memory.** I checked all three against the text, and all three are closed (V9 with a residual note).
- **INDEX legend for DT-096.** The legend (INDEX:278) and the row (INDEX:344) now say "project ruling" correctly. INDEX:198 is now stale: "for no other reason … no other ticket's build asked for it", while DT-041 depends on DT-096 since this pass. Change the row to "Project ruling; also needed by DT-041" and drop "for no other reason".
- **DT-095 base values without measurement.** They are stated as assumptions in DT-095:110, but undercounted. The owner who applies the measurement is contradictory and in practice absent (W10).
- **DT-096 A6 and DT-098 A2 on real engine output.** The failure mode and its fix are stated in DT-096:70: a new sample, with the assertion left as it is. DT-098 does not restate them. The fix has no owner after DT-096 lands, and the network requirement in CI is unstated (W19).

## Not read

- **Read fully:** DT-001, 002, 003, 005, 006, 007, 009, 011, 012, 013, 014, 015, 016, 019, 020, 037, 046, 078, 094, 095, 096, INDEX and README.
- **Read in part, by the lines of each contract:** DT-021, 041, 045, 054, 057, 061, 065, 076, 080, 098, 099.
- **By grep and diff only:** DT-022, 026, 028, 030, 032, 038, 040, 042, 043, 044, 048, 053, 059, 063, 068, 069, 070, 071, 074, 097.
- **Not read:** the other tickets, DECISIONS.md and the root README beyond the lines cited.
- **Not checked:**
  - whether `docker compose up --wait` accepts an exited one-shot dependency on the Compose version in use;
  - registry versions (there was no network).
