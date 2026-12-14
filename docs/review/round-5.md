Names of unrelated projects and local paths are replaced with neutral phrases.

# Backlog review, round 5

Scope: `docs/backlog` at commit 57b16ac (99 tickets, INDEX, README), the root README.md, DECISIONS.md and PROMPTS.md at the same commit, and round-4.md. The question was what the round-4 fixes moved or broke, not whether each finding is closed. The graph, ownership, path-reads and Cyrillic numbers below come from a script I ran on the front matter, not from INDEX.

## Verdict

**Not safe to start wave 1 as written, but close.** One defect blocks DT-001 itself. One decision has to be made before DT-002, the other wave-1 ticket, because DT-002 owns the place where the decision is enforced. Everything else can be fixed before the ticket that owns it.

**Before the first ticket (DT-001, DT-002):**
- **V1.** DT-001 A8's documents check cannot pass, because no ticket owns `docs/backlog/**`. This is a one-line text fix.
- **V4.** Decide how research and review material is cleaned before it enters the repository, and make the history-wide check part of DT-002 A4 and DT-099 A5. The first research moves happen in wave 2, and a commit cannot be taken back once the repository is public.
- **V7, V15 (DT-001 parts only).** Define the `health.probe` label grammar and the sample-path convention in DT-001, which creates every fragment and the Cyrillic check.

**Before wave 2:**
- **V2.** Edit the root PROMPTS.md before DT-007 takes its baseline.
- **V3 (DT-094 part).** DT-094's checks must not judge README.md, or the boundary tickets, before those files can comply.

**Before the owning ticket:**
- V3 (DT-076, DT-078) before wave 4.
- V5 and V6 before DT-080, DT-096 and DT-097.
- V8 before DT-078, DT-061 and DT-065.
- V9 before DT-080.
- V10 before DT-021 and DT-057.
- V11 before DT-020.
- V12 to V17 inside their tickets.

How the round-4 findings stand: of 20, 6 are closed clean (U3, U9, U10, U16, U17, U19). 12 are closed but moved the defect somewhere else. U1 is not closed. U8 is closed except for its mutation, which still cannot go red. That matches the rate measured in earlier rounds.

## Findings, most severe first

### V1. Blocker for DT-001. A8's documents check fails on the backlog itself

- **The line.** DT-001:55 (A8): `node tools/workspace/check.mjs --documents` "reads `git log --diff-filter=A --name-only --format= -- memory docs` and finds that every path ever added there is the assessment file or matches the `owns` list of a ticket in `docs/backlog/`".
- **Why it fails.** The history already adds `docs/backlog/*.md` (101 files). By script, no ticket's `owns` matches `docs/backlog/**`, and DT-001 itself has it in must_not_touch. The check is red on its first run, so DT-001 cannot finish.
- **Also unspecified.** "No path under `memory/` was added before DT-094" does not say how the check finds DT-094's commit.
- **Mutation note.** The third mutation (`docs/guide.md`) would go red, but so does the unmutated tree.
- **Fix.**
  - Exempt `docs/backlog/**` and the assessment file by name in A8.
  - Define "before DT-094" as "before the first commit that adds `docs/decisions/DT-094.md`".
  - Add a case: "the unmutated tree, with the backlog, passes".

### V2. Blocker before DT-007 (U1 not closed, moved from a count rule to a content rule). The frozen first fragment holds sentences that DT-099 A6 must judge `finding`, and nothing can remove them

- **What changed.** The one-sentence rule was replaced by "no name and no detail" (INDEX:21, DT-099:24, A6). That fixed the DECISIONS.md and ADR parts of U1. The root PROMPTS.md was not edited.
- **Sentences that DT-099's own standard ("a sentence that says what that workspace … is made of … does not [pass]") makes findings:**
  - PROMPTS.md:48 "Nx because my starter already uses it";
  - :51 "The starter's Fastify adapter, Prisma and Jest stay";
  - :53 the upgrade agent left "the ORM, the package manager, the CSS framework";
  - :63 "One of my projects already has a provider layer … drives a command line client as a subprocess";
  - :65 "My starter repository has ADRs for the stack … the ones for the backend framework, the ORM …";
  - :70 "The upgrade of the starter showed …";
  - :85 "The working journal is now updated …".
- **Model routing.** DT-099 A6 also lists "subscription or model-routing details". PROMPTS.md:12–17 is exactly the model-routing table.
- **Why nothing can remove them.**
  - DT-007 A5 moves that text byte for byte into `docs/prompts/000-initial.md`.
  - DT-007 A6 lets a fragment replace only a paragraph that carries the marker.
  - DT-071 A6 requires corrections 9 and 11 to stay, by key phrase.
  - DT-099 must not touch PROMPTS.md.
  - So A6 "shall end with no finding" cannot pass.
- **A second problem.** Stripping model routing goes against HR-9/EV-4: the brief asks PROMPTS.md how AI was used to build this. Which models did which job is the content it asks for, not "another setup of the author".
- **Fix, before DT-007 starts.**
  - Rewrite those seven sentences in the root PROMPTS.md to the allowed form, for example "the workspace this project began from", with no list of its parts.
  - Narrow DT-099 A6's category to "the author's own private tools, projects and their configuration". State that the public models and editor clients used to build this are PROMPTS.md content, not findings.
  - Make DT-071's key phrases match the rewritten text.

### V3. Major. Four checks join CI before the files they judge can comply, and those files belong to other tickets

`check:product` (DT-001 A8, DT-008 A1) and the unit suite run on every commit. Each check below is red from the wave it lands until a later ticket that the check's owner cannot reach.

1. **DT-094 A5** (DT-094:56) fails a README architecture section without a link to `memory/architecture/README.md`.
   - The current README Architecture section (README.md:43–59) has no link at all.
   - DT-094 lands in wave 2 and has README.md in must_not_touch. DT-001 is done by then, and DT-070, the next README owner, is wave 12.
   - Result: CI is red for ten waves.
2. **DT-094 A4** (DT-094:42, 54) requires one `CONTRACTS.md` entry per boundary "whose provider exists in the tree", with "an entry is added in the ticket that builds its boundary".
   - Only DT-094 owns `CONTRACTS.md`. None of the boundary tickets mentions it (DT-028, 038, 040, 042, 044, 045, 059, 076; checked by grep).
   - When DT-028 lands `packages/engine` in wave 3, CI goes red, and DT-028 cannot fix it without editing a file it does not own.
   - `CONTRACTS.md`, `OVERVIEW.md` and `memory/techStack.md` are shared or generated files that INDEX:29 does not list.
3. **DT-076 A2/A6** (DT-076:43, 51) fail any intrinsic element, `className`, stylesheet or styling configuration under `apps/web` and `apps/admin`, in CI from wave 4.
   - Those trees are DT-001's generated shells: a Next.js root layout with `<html>`/`<body>`, the generated global CSS and the styling configuration.
   - DT-076 owns only `apps/web/.storybook/**` and `apps/web/src/stories/**`. DT-041 (wave 8) and DT-077 (wave 9) own the rest.
   - Related: DT-046 A1 "a preset the web application consumes" contradicts DT-076:23 "an application … holds no styling configuration".
4. **DT-078 A2** (DT-078:37, 55) names the enforcers and fails "an enforcer on the list that is missing from the tree".
   - DT-078 is wave 4. The HTTP edge check (DT-055) is wave 7, the release gate and `submitTranslation` (DT-045) wave 5, and the page checks (DT-054, DT-065) waves 7 and 9.
   - The list lives in `packages/plans`, yet "a new enforcer is added to the list by the ticket that writes it". DT-054 and DT-065 do not own that file.

**Fix (one rule for all four).** A check may judge only files its own ticket owns, or files whose owner has already landed.
- DT-094 A5 and A4: run on README.md only once `docs/decisions/DT-070.md` exists, and take contract entries from per-boundary fragments (`docs/contracts/<boundary>.md`, owned by each boundary ticket) that a generator assembles. Add `CONTRACTS.md`, `OVERVIEW.md` and `memory/techStack.md` to the generated list in INDEX:29.
- DT-076: the element check skips a file whose owning ticket has not landed. Alternatively DT-001 ships the web and admin shells already returning a placeholder `RootDocument`, which means DT-001 needs the component, so the first option is simpler. Drop "preset the web application consumes" from DT-046 A1, or allow one import of the package preset.
- DT-078 A2: each enforcer declares itself (an exported marker discovered by the check) and is checked when present. A missing enforcer is reported pending until its ticket's decision fragment exists.

### V4. Major, decide before DT-002 (open point c). Research and review material enters the repository with private names, and the only checks look at the tree, not the history

- **What is already in the material.** A grep of the research folder finds:
  - 53 occurrences of a local home path;
  - names of private tools (35, 32 and 124 occurrences of three of them) and "starter" about 117 times;
  - `node_modules` trees inside `07-probes` and `08-adapter-probe`.
- **Where it goes.** DT-002 A4 (DT-002:45) and INDEX:25 put every report and run into the repository. PROMPTS.md:79 adds "the review rounds" (these review files), which no ticket owns.
- **What checks it.**
  - DT-001 A8's `/home/` grep and DT-099 A5 cover tracked files only.
  - DT-098 A7 scans the full history, but for secrets only.
  - DT-099 A8 publishes the repository, and that makes the history public. A name removed from the tree at audit time stays in a commit from wave 2.
- **Ruling on (c).** Not acceptable as it stands. The gate has to sit where the material enters, not at the end.
- **Fix.**
  - DT-002 A4's research index check also fails on `/home/`, on `node_modules`, and on any hit of the external deny list when it is present locally (with a printed "deny list not available" note in CI).
  - Every moving ticket copies reports through that check before committing.
  - DT-099 A5 runs the deny list and the path grep over `git log -p --all`, not over tracked files.
  - Decide now whether the review rounds go in at all. If they do, give them an owner and the same gate.

### V5. Major, before DT-096 and DT-097. The glossary split left four ownership holes

1. **No route serves the system glossary.**
   - DT-097 A1 (DT-097:27) shows "the system glossary on the same screen", and DT-097 "calls only existing API routes".
   - DT-096 owns no `apps/api` path. DT-026's routes "take no glossary id at all: they act on the glossary of the signed-in account".
   - No route returns the system glossary's terms or version.
2. **No extension point for the status resource.**
   - DT-096 A6 (DT-096:56) and DT-026 A3 (DT-026:35) add the glossary, its version and the replacements list to the status resource.
   - The status resource has no field extension point. DT-007:35 lists request fields, source kinds and renditions only, and DT-040 A4 and DT-020 A7 fix the fields.
   - DT-080 avoided the same problem with its own route (`/jobs/:id/improvements`). DT-096 has none, so its executor will edit DT-040 or DT-045 code.
3. **Start-up refusals with no start-up hook.**
   - DT-096 A2 says "the API and the worker shall refuse to accept work while no system glossary version exists". DT-078 A4 says the API and the worker refuse to start when a plan passes a ceiling.
   - Start-up checks live in `apps/api/src/<feature>/startup.ts` and `apps/worker/src/<name>/startup.ts` (DT-007:32–33).
   - DT-096 owns neither (`apps/api/src/glossary/**` belongs to DT-026, which comes later). DT-078 owns no worker path.
4. **Exact duplicate ownership.** `packages/intake/src/request-fields/glossary.ts` is owned by both DT-096 and DT-026.

**Fix.**
- DT-096 owns `apps/api/src/system-glossary/**` with `GET /glossary/system` and a start-up check, plus `apps/worker/src/glossary/startup.ts`.
- DT-045 adds a status-field extension point (`packages/intake/src/status-fields/<name>.ts`) to DT-007's conventions. DT-080 and DT-096 use it.
- DT-078 owns `apps/worker/src/plans/startup.ts`.
- DT-026 drops the duplicate file from its owns and declares that it edits DT-096's field file. Alternatively DT-096's field reads accepted values from a registry that DT-026 extends.

### V6. Major, before DT-080 and DT-096 (open point d). "A translation always runs with a glossary" can be met by an empty glossary, and the improvement stage can undo it

- **Empty seed passes.**
  - DT-096 A2 loads whatever `system.txt` holds. No line requires a term, and no shipped sample exercises one.
  - An empty seed passes A1 to A8, and every job then "runs with" a glossary that changes nothing.
  - DT-098 has no glossary line (point d): the ticket is in the first list as "Needed by DT-098", and DT-098 depends on it only because it is in the first list, which is circular.
- **Improvement stage is not wired to the glossary.**
  - DT-080 A2's `lookup_glossary(term)` has no defined source.
  - DT-080 is wave 7 and DT-096 wave 8. Neither ticket has a line that the tool returns the job's glossary.
  - DT-096:38 orders the correction before the improvement stage, so an accepted agent edit can replace a glossary form, and nothing re-applies or re-checks it.
- **Replacements are not visible to the user.**
  - DT-096's Goal says "the user sees exactly which words it replaced", but no first-list interface line shows the replacements.
  - DT-041 A4 lists none. Only DT-048's open question, in the second list, mentions them.
- **Ruling on (d).** The placement stands as the owner's ruling. The INDEX reason should say so ("owner ruling", not "Needed by DT-098"), and the ruling needs a check on the shipped product.
- **Fix.**
  - DT-096: the seed holds at least N terms from DECISIONS.md "Who this is for", and a sample under `docs/samples/` contains at least one term in a source form.
  - DT-098 A2: the Markdown result's status names `system` with its version and lists at least one replacement.
  - DT-080 declares a glossary port with no default. DT-096 provides it, with an acceptance line that `lookup_glossary` returns the job's glossary.
  - Either the glossary step also runs after `improve`, or DT-058's accepted-translation check refuses an edit that removes a glossary form that was present.
  - DT-041 A4 shows the replacements list on the result screen.

### V7. Major, before DT-001 (grammar) and DT-057 (owner) (open point e). The `health.probe` label is defined in one ticket's prose, the owners are not told, and one owner cannot write its value

- **Where the label lives.** DT-063:27 defines the three label forms and names the owner of each fragment. Of those owners, only DT-001, DT-032 and DT-077 mention the label. DT-020, DT-028, DT-030, DT-054, DT-057, DT-076, DT-050 and DT-052 do not (checked by grep).
- **What breaks.** DT-063's generator fails on a service without the label. It joins CI in wave 8, after those fragments were rewritten by owners who did not know about it.
- **The worker inversion.** DT-063:27 says "DT-057 for the worker (the endpoint of A7)", but the worker health endpoint is DT-063 A7 (wave 8), and `compose/worker.yml` belongs to DT-057 (wave 5). DT-057 cannot point at an endpoint that does not exist, and DT-063 cannot edit the fragment.
- **Volume-only fragments.** `compose/quarantine.yml` and `compose/volumes.yml` declare volumes and maybe no service. DT-001 A6 says "one compose fragment per service".
- **Ruling on (e).** The value forms are adequate. The defect is where the rule lives.
- **Fix.**
  - Move the grammar into DT-001 A6's `compose-check.mjs`, which validates the three forms, and run it through `check:product` from wave 1.
  - Add one clause to each owner's acceptance: "the fragment passes compose-check".
  - Move the worker health endpoint into DT-057, or give DT-063 the label line of `compose/worker.yml`.
  - Allow fragments with no service.

### V8. Major, before DT-078, DT-061 and DT-065. The new 2-jobs-in-flight limit was added without checking who submits concurrent jobs, and its own test cannot run in its wave

- **Who submits concurrent jobs.** The free plan allows 2 jobs in flight (DT-078:20, A7).
  - DT-061 A1 runs a constant arrival rate, and A2 runs small documents "arriving from two users" while a 200-page PDF runs.
  - DT-065 A5 runs "two small jobs" beside the 200-page fixture.
  - None of them says which accounts or which plan they use. From one free account, the third job is refused with `translations_at_once_limit`.
  - The load test would then measure refusals, not latency, and DT-065 A5 might never start its third job.
- **DT-078's own tests.**
  - A7 (DT-078:47) tests the refusal "on the REST route, on the MCP start tool and for a YouTube link".
  - A3 (DT-078:39) tests "through the REST route and through the MCP file path".
  - DT-078 is wave 4. REST is wave 6 (DT-040), MCP wave 8 (DT-042), and the YouTube link DT-032 (second list).
  - The test plan's "reported as skipped" clause covers A3 and A6 only, and nothing re-runs A3 or A7 un-skipped later.
- **Fix.**
  - DT-061 and DT-065 seed a load plan, a second plan row with a stated limit, and record it in the summary. One DT-061 case shows the free plan refusing.
  - DT-078 A3 and A7 test at `submitTranslation`.
  - The door-level halves move to DT-040 and DT-042, and to DT-032 for the link: one line each, "a third job is refused with `translations_at_once_limit`".

### V9. Medium, before DT-080 (U8 closed except for its mutation). The record mutation still cannot go red

- **The mutation.** DT-080:75, second mutation of A6: "write the record on a connection outside the fenced write; the paused-worker case of A7 goes red on its record count".
- **Why it survives.** In A7 the stale worker is paused after turn 2. On resume its next fenced write, the turn-3 store, is refused, so the handler never reaches the block-result write where the record is stored. Writing the record outside the fence changes nothing the test sees.
- **Also unstated.** If records carry a unique key on (job, block), a second record is refused anyway. The ticket does not say whether they do.
- **Fix.**
  - Add an A7 case that pauses the stale worker after its last turn and immediately before the block-result write.
  - State whether records are unique per (job, block). If they are, the mutation must also drop the key.

### V10. Medium, before DT-021 and DT-057 (U2 moved). Handler and job deadlines are declared everywhere and enforced nowhere, and `prepare`'s deadline does not grow with the document

- **Not enforced.**
  - DT-095 ships handler deadlines and job deadlines. DT-021:37 makes every handler export one.
  - No acceptance line ends a handler that passes its deadline, or fails a job past its job deadline.
  - DT-057 A3 keeps a live handler's item "however long the work takes", so a handler that is stuck with a live heartbeat holds its item forever.
  - DT-065:59 nevertheless promises that past the job deadline "the job then ends `failed` with a code", and it cites DT-057, a stale citation that should now be DT-095.
- **`prepare` does not grow.**
  - DT-021:37 says a kind whose work grows with the document has a deadline that is a function of the payload.
  - DT-095:42 and 65 give `prepare` a fixed 120 s, and the relation checks one transaction (DT-095:67).
  - DT-061 A4 measures the whole `prepare` of a page-ceiling document and never compares it with that deadline.
- **Fix.**
  - Add a DT-057 line: a handler past its deadline is ended and its item released or failed with `handler_deadline_exceeded`.
  - Add a reaper line: a job past its job deadline is failed with `job_deadline_exceeded` through DT-020's transition function, with a mutation.
  - Make `prepare`'s deadline a function of the page count.
  - DT-061 A4 compares the measured total with it.

### V11. Medium, before DT-020 (U14 moved). The lint test cannot be built or run as written, and one mapped error code was never observed

- **The lint test.** DT-020 A4 requires that `pnpm nx lint db` "exits non-zero on a fixture file outside the package that compares an error code with `P2002`".
  - DT-020 owns only `packages/db/**`, so it cannot create that fixture.
  - `nx lint db` lints the `db` project only, so it would never see a file outside it.
  - The rule must sit in the root lint configuration, which DT-001 owns, and be tested by a workspace lint run.
- **The unobserved code.** DT-020:27 says the three properties were "all seen in the run", including pool waits as `P2024`.
  - The research outputs contain no `P2024` (by grep).
  - DT-009:30 itself lists pool exhaustion as not measured.
  - With Prisma 7 driver adapters, the pool wait may surface as the `pg` pool's error rather than `P2024`.
- **Fix.**
  - DT-020 ships the rule as an exported lint plugin, and DT-001's root configuration enables it.
  - A4's command becomes `pnpm nx run-many -t lint` on a fixture project inside `packages/db/fixtures`.
  - Replace "`P2024`" with "the error the library raises for a pool wait, as A4's test records it", and drop "all seen in the run".

### V12. Minor. DT-095 A2 cannot have a violating case for one of its relations

- **The relation.** DT-095:67: "the improvement budget plus the claim lease plus the engine call is no longer than the bridge deadline".
- **Why it cannot be violated.** The budget is derived as bridge deadline − lease − engine call (DT-095:57), so the sum always equals the deadline. No single base value can violate it.
- **Why the test plan cannot be followed.** A2's plan requires one violating case per relation, with a count assertion (DT-095:85). The executor will either fake the case or drop the relation and fail the count.
- **Fix.** Replace it with "the improvement budget is positive". The third A2 mutation already guards the rule itself.

### V13. Minor. DT-048 A1's expected numbers are impossible, and A2's mutation cannot go red

- **A1.** DT-048:33 expects "the last page shows 133 to 137 of 137".
  - With the offered page sizes of 20, 50 and 100 (DT-048 open question), the last page is 121–137 or 101–137.
  - The test plan (DT-048:47) adds a job mid-walk, which makes the total 138.
- **A2 mutation.** DT-048:53, "keep the plaintext in component state across navigation; red after the reload". A reload clears component state with or without the mutation.
- **Fix.**
  - State the page size the test uses and expect "121 to 137 of 138", with each of the original 137 shown once.
  - Make the A2 mutation "persist the plaintext to sessionStorage".

### V14. Minor, before DT-001. The Cyrillic allow-list is DT-001's file with no way for later tickets to extend it

- **The rule.** DT-001:27 and A8 allow Cyrillic only under paths in `tools/workspace/sample-paths.json`, which DT-001 owns.
- **Who will need it.** Later tickets add Ukrainian sample text in places DT-001 cannot list in advance:
  - stories in `packages/ui/src/screens/**` (DT-046 A3, DT-041);
  - the golden dataset (DT-060);
  - the glossary tables (DT-096);
  - prototype pages (DT-004).
- **Already true today.** The backlog's DT-014 and DT-028 contain Cyrillic.
- **Fix.** Use glob conventions (`**/fixtures/**`, `**/*.stories.*`, `**/samples/**`, `docs/backlog/**`), plus a discovered per-package `sample-paths.json`.

### V15. Minor (open point b and ownership tails)

- **Ruling on (b).** DT-001 owning `compose/**` and `apps/**` while later tickets own fragments inside is acceptable as a creation scope, but only if the rule is written down: a more specific `owns` of a ticket that depends on DT-001 takes over the path. Today it contradicts INDEX:29, "one ticket owns one package or one folder", and it is the root of V3.3.
- **Exact duplicate owns found by script** (all sequential pairs):
  - DT-001/DT-070 `README.md`;
  - DT-001/DT-063 `packages/logger/**` and `packages/telemetry/**`;
  - DT-001/DT-043 `packages/auth/**`;
  - DT-040/DT-055 `apps/api/src/uploads/**`;
  - DT-004/DT-069 `docs/design/screens.json`;
  - DT-096/DT-026 (see V5).
- **DT-069 edits DT-004's files.**
  - A2's test lives in `docs/design/prototype/check.spec.mjs`, and A3 adds a `--snippet` mode to DT-004's `check.mjs`, both owned by DT-004.
  - A3 also now requires "equal in text" to `docs/mcp.md`, which DT-066 writes five waves later, with a draft fallback until then. Once DT-066 lands, re-running DT-069's check compares against new text that DT-069 can no longer edit.
- **Reads without a dependency.**
  - DT-071 A2 reads `docs/design/screens.cut.json` (DT-076) without depending on DT-076.
  - The `--cut` writer writes a file that DT-076 owns after DT-076 is done. List it as a generated record.
- **DT-026 A3** requires the subtitle path, but DT-031 is not among its dependencies.
- **DT-070:23** "Runs after" omits DT-048 and DT-097, whose screens the README may describe.

### V16. Minor. Stale or contradictory text

- **Status codes disagree.** DT-053 A6 and DT-063 A4 answer "404 to any other role". DT-043 A8 answers 401, and DT-043 A4 answers `admin_role_required`, for the same callers.
- **Stale lines.**
  - DT-041:22 still says the inventory holds each screen's "status", which DT-004 removed.
  - DT-065:59 cites DT-057 for the job deadline instead of DT-095.
  - The DT-048 file slug still says "glossary".
- **U12 tail.** DT-007 A6's and DT-071's tests need fixture files containing a marked paragraph. Unless those fixtures also build the marker at run time, DT-099 A4's grep (which excludes only `docs/backlog`) hits them.

### V17. Minor. Owner rulings that are prose only

- **Jest.** "Jest for api/worker/packages" has a check only in ADR 0014 (DT-009, second list). Add to DT-001 A4: the workspace check prints the test runner per project and fails if `api`, `worker` or any package uses another.
- **pg-boss.** pg-boss as the queue is checked only negatively (no BullMQ or Redis, DT-001 A4) and in record 0004.

## U1 to U20

| # | Ruling | Where it stands now |
| --- | --- | --- |
| U1 | **Not closed** (part moved) | ADR wording (DT-009:31, DT-005) and the foreign-content list (DT-001:73) are fixed, and the DECISIONS.md count rule is gone. The frozen PROMPTS.md sentences remain, now as content findings: V2. |
| U2 | Closed but moved | Batches (DT-024 A1, DT-021 A5), mapped errors (DT-020 A4) and the timeout + wait < heartbeat relation (DT-095:67) are in place. The bound moved to the fixed `prepare` handler deadline, and no deadline is enforced: V10. P2024 is asserted, never observed: V11. |
| U3 | Closed | DT-095 is wave 2. By script, only DT-009, DT-014 and DT-020 mention the module without depending on it, and all three mentions are prose. New: tautological relation, V12. |
| U4 | Closed but moved | Labels plus `serviceHealth()` (DT-063 A8, DT-077 A4), with `unknown` and `completed`. The owners are not told, and the worker endpoint is inverted: V7. |
| U5 | Closed | Audience at the choke point, DT-043 A8 with three mutations. DT-077 A2 and A3 agree. Tail: 404 against 401, V16. |
| U6 | Closed but moved | Ownership (DT-076:10), DT-046 A3, the `--final` mode in DT-098 A8 and the cut list are in place. The CI mode now runs over shells it cannot fix: V3.3. |
| U7 | Closed but moved | Term model (DT-096:23–28), the split, and the seed slot (DT-020 A1) are in place. New holes: V5, V6. |
| U8 | Closed, mutation still vacuous | PDF order and occurrence count, and "handled" counted from records, are in place (DT-080:31). Record mutation: V9. |
| U9 | Closed | DT-002 A2 wording list includes "no difference decides" and "not risks"; DT-009:31 and DT-005:37 give rows for and against. |
| U10 | Closed | The web runner is named in `AGENTS.md` (DT-001 A8); no `--testPathPattern` anywhere. |
| U11 | Closed but moved | The jobs-in-flight limit (DT-078 A7), uploads at once separate (DT-055 A4), limits read at intake only (A3). Moved into the load and recovery tests, and A7 is untestable in its wave: V8. |
| U12 | Closed | The path exclusion and the run-time marker are in place. Tail: fixtures, V16. |
| U13 | Closed but moved | Named enforcers (DT-078 A2). The check fails in its own wave and needs other tickets to edit its list: V3.4. |
| U14 | Closed but moved | Raw row type checked at run time (DT-020:29, DT-021 A5 fourth mutation) and the re-date rule (DT-020:23) are in place. The lint test is unownable and unrunnable: V11. |
| U15 | Closed, with a new contradiction | `RootDocument`, `className` and styling (DT-076:23). DT-046 A1's preset conflicts: V3.3. |
| U16 | Closed | Bounding boxes (DT-041 A1), with the row-reverse mutation. |
| U17 | Closed | HR-1 cites DT-005 A1 and A4. My waves equal INDEX's. The work-arrangement line is gone. |
| U18 | Closed but moved | Cyrillic (DT-001 A8), queue off and Prisma 7 precondition (DT-001 A4), research (DT-002 A4). Moved: the sample-path ownership (V14) and the private-names gate (V4). |
| U19 | Closed | DT-048 no longer depends on DT-026; the glossary screen is DT-097. The slug is stale. |
| U20 | Closed but moved | DT-094 is in the first list, DT-001 no longer imports `memory/` and `docs/`, and `AGENTS.md` routes only to documents that exist. Moved: V1 (unowned backlog), V3.1 and V3.2. |

## Graph, recomputed from front matter

- **Counts.** 99 tickets: 83 scheduled, 15 deferred, 1 dropped. No cycle. No scheduled ticket depends on an unscheduled one.
- **Waves.** With the "Runs after" edges (DT-063→052, DT-070, DT-071 = every non-first-list ticket, DT-098), the waves equal INDEX exactly: 1: DT-001, 002; … 8: …, DT-063, 096; 9: …, DT-077; 14: DT-099. Without those edges, DT-063 moves to wave 7 and DT-077 to wave 8, as INDEX says.
- **Critical path.** 14 tickets, as INDEX states. There are 13 paths of that length on depends_on alone, including the paths through DT-080, DT-059, DT-027→036 and DT-022→068, which INDEX does not list. That costs nothing.
- **First list.** 65 tickets, closed under depends_on. DT-098's depends_on equals the first list minus DT-098 and DT-099.
- **Reads of files owned by a later-wave ticket that is not a dependency:**
  - real: DT-080 `lookup_glossary` → DT-096 (V6); DT-057 worker label → DT-063 A7 (V7); DT-078 enforcers → DT-045, 054, 055, 065 (V3.4); DT-078 A3/A7 doors → DT-040, 042, 032 (V8); DT-069 A3 → `docs/mcp.md` of DT-066 (V15);
  - prose only, harmless: DT-007 → DT-004 draft, DT-012 → DT-023/058 slices, DT-018 → `packages/queue/testing`, DT-017 → `compose/quarantine.yml`, DT-094 → `openapi.json`.

## Owner rulings: acceptance line with a check?

| Ruling | Line | Holds? |
| --- | --- | --- |
| Always a glossary, system by default or the account's own | DT-096 A2, A3, DT-026 A2 | Only formally: an empty seed passes, the improvement stage can undo it, and DT-098 has no line (V6) |
| Plan limits in account settings | DT-078 A5, DT-079 A1 | Yes |
| Jobs-in-flight limit at intake, both doors, free plan | DT-078 A7, DT-045 A6 | Yes, but untestable in its wave (V8) |
| Inert upgrade button, main screen and Settings | DT-041 A1, DT-079 A2 | Yes; the inertness test is in DT-079 (second list) |
| Admin application: separate service, own sign-in, overview only | DT-077 A1–A6, DT-043 A8 | Yes |
| Storybook its own service; web takes every element from the package | DT-076 A1, A2, DT-041 A6 | Yes (CI timing, V3) |
| History paginated | DT-040 A8, DT-048 A1 | Yes (V13 numbers) |
| Tokens page explains MCP | DT-048 A2, DT-069 A3 | Yes |
| Improvement work visible | DT-080 A6, DT-041 A2, A4 | Yes |
| Source on the left, target on the right | DT-041 A1 (bounding boxes) | Yes |
| NestJS on Fastify, Prisma 7, TypeScript 6.0.x | DT-001 A4, DT-005 A4 | Yes |
| Jest for api, worker and packages; pg-boss | DT-009 A3 (second list), DT-021 | Prose or second list only (V17) |
| Repository English only | DT-001 A8 | Yes (V14) |
| DT-099: no marker, verified documents | DT-099 A4 | Yes |
| DT-099: no names or detail of other projects | DT-099 A6 | Cannot pass (V2), history not covered (V4) |

## Brief coverage

- **Hard requirements.** Every hard requirement, MVP item, evaluation bullet, test step and Before Submitting box maps to a first-list acceptance line in INDEX's requirement table. I spot-checked the changed citations (HR-1, HR-7, HR-9, BS-3, EV-2d, EV-5b, EV-5c, IM-2, MVP-4, the kill trace): all mean what they claim.
- **Not mapped:**
  - "Agency" (section 1) and "Read the code, then talk it through" (step 8). Neither can be ticketed, and the table could say so.
  - "Tests that pin down behaviour worth protecting" (What Impresses Us), which is covered in substance by EV-2f.
- **Indirect breakage.** EV-2c's measured concurrency (DT-061 A2) is put at risk by the new plan limit (V8). That is not a mapping gap, but it breaks the line that owns the row.

## Not read

- **Read fully:** DT-001, 004, 007, 020, 026, 041, 043, 048, 057, 063, 069, 070, 076, 077, 078, 095, 096, 097, 098, 099, INDEX, the backlog README, and the root PROMPTS.md.
- **Read by acceptance and changed lines:** DT-002, 005, 009, 021, 024, 046, 061, 065, 071, 079, 080. The DT-080 test plan was read in part.
- **By grep only:** DT-014, 018, 028, 031, 040, 042, 045, 049, 053, 054, 055, 062, 066, 073, 075, 090.
- **Not read:** the other tickets, DECISIONS.md and the root README beyond the lines cited; the generated workspace (it is not in the repository); the research reports themselves (grep only).
- **Not checked against the registry:** the version claims (NestJS 12, Next.js 16, Prisma 7). I had no network.
