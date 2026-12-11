Names of unrelated projects and local paths are replaced with neutral phrases.

# Backlog review, round 7

Scope: `docs/backlog` at 2f3a281 (the round-6 fix pass), read against round-6.md. One question: can an implementer start DT-001 and DT-002, and then the 17 wave-2 tickets, with only the ticket, its dependencies, README and INDEX? The test is that they never have to ask a question, and that no acceptance line is red on a correct tree or impossible to satisfy.

Paths are relative to the repository root unless they start with the name of the research folder. This report holds no machine path and no text in another language, so it can pass the entry gate unchanged.

## Verdict

**Wave 1 safe: no.** It is close. What is left is five sentences of text plus one owner action, and no new mechanism.
- DT-001 and DT-002 each write a decision fragment in a format that does not exist yet. The DT-007 generator will then refuse those fragments, and DT-007 cannot edit them (X1).
- DT-001 must create the configuration slice that DT-007 generates `.env.example` from. Nothing says so (X2).
- DT-001's manifest checks can go red on DT-002's own probe folders, which are in the same wave (X3).
- DT-002 must bring in review rounds that its own rules refuse, with no rule for how they may be changed (X4).
- The deny list does not exist, and its format is not written anywhere (X5).

**Wave 2 safe: no.** DT-007 cannot pass A1 or A7 on a correct tree until X1 and X2 are fixed, both in text that wave 1 owns. Once X1 to X5 are fixed, the other 16 wave-2 tickets can start. Each has at most a one-line ambiguity that its implementer can resolve alone (the list near the end).

**Verified by running, not only read.** I ran a throwaway compose project in the scratchpad, on Docker Compose v5.5.1, with only local images and no repository file touched. The round-6 design holds:
- `${VAR:?message}` makes `docker compose config` exit 1 and print the message when `.env` is absent.
- The root `.env` interpolates variables inside included fragments.
- `depends_on` with `service_completed_successfully` works across two included fragments.
- A one-shot service that carries a `healthcheck` still lets `docker compose up --wait` exit 0, and `ps --all` shows it as exited 0 with an empty health field.

So DT-020 A1, which gives the migrator a healthcheck, is coherent. The healthcheck is ignored once the container exits.

**Also verified:**
- **DT-095 arithmetic:** recomputed every derived value (below).
- **`owns` overlaps:** computed from the front matter of every ticket. No overlap without a dependency involves a wave-1 or wave-2 ticket.
- **Current tree:** no non-ASCII character in any tracked file outside the backlog and the assessment.

## Findings, most severe first

### Blocks the start

**X1. Fragment format: the mandatory decision fragment fails DT-007's generator, and the first fragments are written before the format exists.**
- **The rules.**
  - README:44 and INDEX:29 make `docs/decisions/DT-NNN.md` mandatory, "one line when it has nothing to record".
  - DT-007 A6 (DT-007:57) says "a fragment that declares no section, an unknown one, or a replacement where no marked paragraph exists shall fail generation with its path".
  - DT-007 A7 (DT-007:59) requires `node tools/gen/all.mjs --check` to exit 0 on the tree.
- **Why it fails.**
  - How a fragment declares its section is defined nowhere before DT-007 (DT-007:23 says only that "a ticket's fragment declares the heading it belongs to").
  - DT-001 and DT-002 (wave 1) write their fragments first, and so does every wave-2 ticket that lands before DT-007. The DT-001 fragment holds the output of the documents history check (DT-001:59). The DT-002 fragment holds the gate output (DT-002 A4).
  - None of those fragments can declare a section in a format nobody has defined. A one-line "nothing to record" has no section in DECISIONS.md that fits it.
- **Result.**
  - DT-007 A7 is red on a correct tree, and DT-007 may not edit another ticket's fragment.
  - If DT-007 relaxes A6 instead, the mutation lines of A6 no longer hold.
  - Assembled into DECISIONS.md, gate outputs and one-line placeholders would also pad a file the brief grades.
- **Smallest fix.** One sentence in README:44: "The first line of a fragment is `section: <a second-level heading of the root file>` or `section: none`; a `none` fragment is kept as a record and is not assembled into the root file." Then change DT-007 A6 to "a fragment with no `section:` line, or an unknown section, fails generation".

**X2. No ticket creates the configuration slice that DT-007 A1 generates `.env.example` from.**
- **What DT-007 needs.** DT-007 A1 (DT-007:47) generates `.env.example` "from the configuration slices in `packages/config/src/slices/` … and nothing else". The output must keep the empty `OPENAI_API_KEY` and "the database entries with their local development values". DT-007:25 adds that a value is written only where "its slice marks" a local development value.
- **Why DT-007 cannot meet it.** DT-007 has `packages/**` in must_not_touch.
  - DT-001 owns `packages/config/**` but never mentions a slice. The word does not occur in DT-001.
  - No ticket owns a database slice. The first slice that holds the provider key is `slices/llm.ts` of DT-022, in wave 5.
  - DT-095 (wave 2, no dependency on DT-007) writes `slices/deadlines.ts` in a shape of its own choosing. DT-007 may meanwhile define another shape.
- **Result.** DT-007 A1 cannot be met with files DT-007 may touch, and two parallel tickets invent the slice shape.
- **Smallest fix.** One sentence in DT-001 Context:27: "DT-001 creates `packages/config/src/slices/` with the shape every slice uses (per variable: name, comment, parser, and an optional local development value) and `slices/database.ts`, which declares the database credentials with their local values and the empty `OPENAI_API_KEY`." If DT-022 should own the key later, add one row to the INDEX takeover table.

**X3. DT-001's manifest checks can go red on the probe folders of DT-002 (same wave), DT-009 and DT-037.**
- **The lines.**
  - DT-001 A4 (DT-001:51): "no queue library other than `pg-boss` in any manifest (none at all until DT-021 adds it)", and "the test runner of every project".
  - DT-001 A8 (DT-001:59): "no … dependency outside the declared ones".
- **The probes.** "Each probe script installs its own dependencies in its folder" (DT-005:59, DT-009:62, DT-019:45, DT-037:41).
  - The research probes that move in declare `pg-boss` in their own `package.json`: `10-data-probes/a-stale-worker/` in the research folder, `07-probes/pgboss/`, `10-data-probes/b-orm/prisma/` and `12-stack-depth/b-data-access/`. DT-002's queue and stale-worker probes are of this kind.
  - DT-009's test-runner probe runs Vitest.
- **Why it blocks.** If DT-001 reads "any manifest" literally and wires the check into CI, as DT-001:77 invites, DT-002's probes turn it red. Neither ticket may edit the other's files.
- **Smallest fix.** One phrase in A4 and A8: "in the root manifest and the manifests of projects under `apps/` and `packages/`; a probe folder under `tools/probes/` is judged by the entry gate and the research index only".

**X4. DT-002 must bring in review rounds that its own rules refuse, with no rule for changing them.**
- **What the rules require.** DT-002 A4 (DT-002:51) and INDEX:27 put "the review rounds that exist when DT-002 lands" under `docs/review/`.
- **What the rounds hold.**
  - Ukrainian quotes of the owner: 13 lines, in round-1, round-3, round-4 and round-6. Example: round-4:104, :123, :165 to :186, :226, :241, :243.
  - Absolute machine paths: round-1, 3, 4, 5 and 6, nine occurrences in all.
- **What the rules allow.**
  - INDEX:25 and DT-001:31: text in another language appears "only as sample content", and a review round is no sample.
  - The gate refuses the paths (DT-002:27).
  - Nothing says whether a round may be edited on the way in. DT-002:31 covers "a report written in Ukrainian" and says nothing about owner quotes inside an English report.
- **Result.** The implementer must ask whether to translate the owner's words, register the rounds as sample paths, or leave them out.
- **Smallest fix.** One sentence in DT-002:25: "A round enters with machine paths made relative to the repository and each quote in another language given in English and marked as translated; nothing else in it changes." The alternative is deletion: drop the review rounds from the repository (INDEX:27, DT-002:25, A4).

**X5. The deny list does not exist, and its format is written nowhere. Owner action.**
- **Where it is required.** INDEX:27 and DT-002:27 require `ENTRY_DENY_LIST` "supplied before DT-002 starts".
- **What I found.** It is not set in this environment. The session notes and decision-log files do not mention it, and no file under the working folder is named like it.
- **Why the format matters.** DT-002 writes the parser, so the owner cannot know the format the file must have.
- **Smallest fix.** One sentence in INDEX:27: "One entry per line: a line starting with `/` or a drive letter is a path prefix, any other line is a name matched case-insensitively; `#` starts a comment." Then the owner creates the file and sets the variable before wave 1.
- **Related, in DT-002's own text.** The committed gate output (DT-002 A4) must not echo the list's entries. Say "the output names files and rule kinds, never an entry".

### Does not block the start; fix before the named ticket lands (each one sentence)

**X6. DT-001 brings in the generated workspace without the gate.**
- **Where the names are most likely.** The workspace is the most likely carrier of the private names that DT-099 A5 hunts: the starter's name in comments, docs, lock-file metadata or generator defaults.
- **Why nothing catches them.** DT-001's own checks keep no list of names (DT-001:77). DT-001 and DT-002 run in parallel, so the gate may not exist yet (DT-001:97 hands machine paths and private names to DT-002 and DT-099).
- **Why it matters.** A name that lands in DT-001's commit is found only by DT-099 over the full history, and then only a history rewrite helps.
- **Fix.** Add a line to DT-001 A8: "before its commit, `grep -rnIiF -f "$ENTRY_DENY_LIST" .` (excluding `.git`) prints nothing, and the count is committed in `docs/decisions/DT-001.md`."

**X7. The non-Latin letter check of DT-001 A8 says "no kind of file is exempt" (DT-001:31), which includes binaries.**
- **Who is hit.** DT-046 ships font files (A3), and DT-014 commits fixture PDFs and output PDFs (DT-014:63).
- **Why they go red.** Compressed binary data decoded as UTF-8 yields Cyrillic code points by chance. The fixture PDFs sit outside `samples/` and are not registered.
- **Fix.** "The check reads the files git classifies as text."

**X8. Nobody creates the database roles or wires the `app` connection into the API and worker fragments.**
- **What the tickets say.**
  - DT-001:27 puts the superuser, `migrator` and `app` passwords in `.env.example`.
  - DT-020:23 says the roles' credentials "come from `.env`" and edits only `compose/migrate.yml`.
- **What no ticket says.** Who runs `CREATE ROLE … PASSWORD`, and who passes the `app` connection to the API. `compose/api.yml` has no takeover row (INDEX:45), so it stays DT-001's for good.
- **Why it matters.** DT-001 builds shells that "answer health checks and nothing else" (DT-001:93), so it has no reason to add a database connection. After it lands, no ticket can add one to the API fragment.
- **Fix.** One sentence in DT-001:27: "The PostgreSQL fragment creates `migrator` and `app` with their passwords at first start, and the API and worker fragments pass the `app` connection built from the variables; DT-020 grants the privileges."

**X9. The brief's literal step 2 now fails. Product risk, owner decision.**
- **The conflict.** The brief's procedure is "Clone the repo fresh" then "`docker compose up --build`" (assessment lines 141 to 142; Before Submitting: "`docker compose up --build` runs without errors"). With `:?` variables, a reviewer who skips `cp .env.example .env` gets an error by design (DT-001 A2).
- **Why it is consistent but risky.** DT-007, DT-008, DT-070 and DT-098 all add the copy step. The README carried the copy step before. But a reviewer following the brief literally fails at step 2.
- **Option, verified on Compose v5.5.1, without a new mechanism.** Each fragment that needs a credential lists `env_file: [{path: ../.env.example}, {path: ../.env, required: false}]`. The values live only in `.env.example`, which A1 already allows. No compose file holds a password or a default. `docker compose up --build` then starts with or without `.env`, and `.env` wins when present.
- **Cost of the option.** It drops the second half of A2, the stop without `.env`.

**X10. DT-001 A7 measures the footprint "on a clean machine state", undefined (DT-001:57).**
- **The hazard.** On the owner's machine the obvious reading is a global `docker system prune` or `builder prune`. That machine holds images of other projects; I saw several unrelated ones.
- **Fix.** "Measured with this compose project's own images, volumes and build cache, removed by the project's label before the run; nothing global is pruned."

**X11. `docs/README.md` and the architecture onboarding can never link to the runbook (DT-063) or the diagrams (DT-003).**
- **What the tickets expect.** DT-094:82 says the runbook is "reached through the index (DT-063)" and the onboarding "links to [the diagrams] when they exist".
- **Why it cannot happen.** Both files belong to DT-094. DT-063 and DT-003 do not own them, and DT-003 does not depend on DT-094.
- **What A2 does.** A2 (DT-094:54) fails a dead link, so DT-094 cannot add the links ahead either.
- **Fix.** One sentence in A2: "A link into a path owned by a ticket whose decision fragment does not exist is printed as pending (the pending rule of the backlog README)." DT-094 then writes both links now.

**X12. `docs/research/README.md` is generated but is not in the generated-files list.**
- **The conflict.** DT-002 owns the file (DT-002:10) and generates it (DT-002:25). Every wave-2 ticket that adds a probe or a report must regenerate it, because DT-046:43 and the others say their work "is listed by the research index". INDEX:66 does not list the file among the generated files, so regenerating it edits a file the ticket does not own.
- **Fix.** Add "the research index" to the list in INDEX:66.

**X13. DT-001 creates two gitlinks at paths it does not own.**
- **The conflict.** DT-001 registers `vendor/pdf-engine` and `tools/archify` (DT-001:25), which creates gitlinks at those paths. Neither path is in DT-001's `owns` (DT-001:10). DT-003 and DT-030 own them, and the INDEX takeover table has no row for either.
- **Fix.** Add both paths to DT-001 `owns` and two rows to INDEX:35.

### The implementer can resolve inside the ticket

- **DT-001 A6 against A2.** A2 requires `docker compose config` to exit non-zero without `.env`, and A6 requires `docker compose config --quiet` to exit 0. State that A6 runs after the copy.
- **DT-001 A4 and DT-003 A5.** `pnpm install --frozen-lockfile` passes with the archify submodule checked out only if DT-001's workspace globs exclude `tools/*`. Say so in DT-001.
- **DT-019 A4** (DT-019:35) asserts "eight rows per era" but lists seven cases. The research output (`07-probes/nestmcp/run2-output-2026-12-10.txt` in the research folder) also has `initialize` and a tool call without a token. Name the eighth.
- **DT-020 A7** (DT-020:51) returns `improved_blocks` and the `low_confidence` flag and count. The column list in DT-020:31 omits them, and no later ticket owns a core-schema migration for them (DT-024 and DT-080 own no `jobs` migration). DT-020 must add the three columns; add them to :31.
- **DT-009** reads the workspace's Jest configuration (A3) and the web runner name from `AGENTS.md` (DT-009:33). Both come from DT-001, but DT-009 depends only on DT-002. Add DT-001 to `depends_on`.
- **DT-095.**
  - **20 kB means 20,000 bytes.** The 20 kB row (130 s and 4030 s) is right only at 20,000 bytes. At 20,480 bytes the file is 205 units in 2 batches, which gives 140 s and 4040 s. Round 6's note that the kB reading does not matter was wrong. Write "20,000 bytes".
  - **"Errs on the long side" (DT-095:68) is unsupported.** The 2 s per unit ignores the agent turns of the improvement stage, which can reach 4 × 6 × 125 s per unit.
  - **"Raises the ceiling" presumes the measurement comes out faster.** Write "sets the ceiling" (DT-095:68).
- **DT-002.**
  - Its `tools/**/*.spec.mjs` tests and its scripts need a runner and possibly dependencies, but it does not own the root manifest. Use `node:test` and built-ins only, or ask DT-001 to glob `tools/*` into the workspace.
  - Rerun outputs may print the runner's absolute paths. The probe scripts must print relative paths, or the gate refuses their own output.
- **DECISIONS.md:47.** "The engines … Their source is attached as submodules" (plural) contradicts DT-001's "exactly two" submodules: the translation engine's source is not attached. This is DT-071's to correct.

## DT-095, recomputed

| Derived value | Result |
| --- | --- |
| Fenced transaction timeout | 6 + 200 × 0.02 = 10 |
| Engine call | 30 × 2 + 5 = 65 |
| Model call | 60 × 2 + 5 = 125 |
| Bridge deadline | 300 − 20 = 280 |
| Improvement budget | 280 − 75 − 65 = 140 |
| `unit` | 75 + 65 + 4 × 6 × 125 + 60 = 3200 |
| `prepare` | 20,000 B: 200 units, 1 batch, 130. 170,000 B: 1700 units, 9 batches, 210 |
| Text job | 130 + 3200 + 400 + 300 = 4030, and 210 + 3200 + 3400 + 300 = 7110 |
| Largest size that fits | 174,500 B: 1745 units, 9 batches, 210 + 3200 + 3490 + 300 = 7200. One unit more gives 7202 |
| 175 kB mutation | 7210, red as stated |
| PDF run | 405, 3360, 6360 |
| `pdf-run` handler | 465, 3420, 6420 |
| PDF job | 1230, 7140, 13140 |

Every value matches the ticket.

**Can each relation of DT-095:76 fail alone?** I checked every one by raising or lowering one base value with raw values; each can, without the loader of A4:

| Relation | Value changed | Result |
| --- | --- | --- |
| Heartbeat against expiry | heartbeat 28 | 61 > 60 |
| Fenced plus wait against heartbeat | wait 11 | 21 ≥ 15 |
| Fixed handler deadline against fenced plus wait | `finalize` 10 | 10 < 14 |
| Reaper against expiry | reaper 61 | 61 > 60 |
| Engine call against lease | lease 60 | 65 > 60, budget 155 still fits |
| Model call against budget | lease 91 | budget 124 < 125, engine call 65 < 91 still holds |
| Ceiling | 175 kB | 7210 > 7200 |
| Translator timeout against start-up | start-up 300 | 300 = 300 |
| `inspect-upload` | scanner 200 | 230 > 180 |
| Transcript fetch | handler 90 | 95 > 90 |
| `chat-turn` | 100 | 125 > 100 |
| Header against body | header 400 | 400 > 300 |
| Renewals against receive lease | renew 31 | 62 > 60 |
| Upload reaper against lease | reaper 61 | 61 > 60 |

## Round-6 findings W1 to W19

| # | Ruling | Where it stands |
|---|---|---|
| W1 | Closed, moved | Two commands with `:?` variables (DT-001:27, A1 :45, A2 :47, INDEX:23), verified on Compose. Moved: the slice behind `.env.example` (X2), the roles and the `app` wiring (X8), the brief's literal step 2 (X9). |
| W2 | Closed | Both submodules are named with tag and protocol, and a third fails (DT-001:25, A8 :59). DT-003:21 and DT-030:27 move only the commit. Residual: the gitlink paths are not in DT-001 `owns` (X13). |
| W3 | Closed | Placeholder one-shot in DT-001:33, dependency in the waiting fragments, DT-020:23 takes it over, INDEX:45. Verified: cross-fragment `depends_on` and `up --wait` with an exited one-shot that has a healthcheck. |
| W4 | Closed, moved | One rule: `docs/sample-paths/DT-NNN.json` (README:46, INDEX:25, DT-001:31, A8). Records describe and point (DT-002:31, DT-014 A2 :45). Fragments named in DT-011:45, DT-012:43, DT-014:61, DT-015:45, DT-046:43. Moved: binaries (X7), the review rounds (X4). DT-028's detector not checked. |
| W5 | Closed | The gate matches only deny-list prefixes, and a container user's home is a passing test case (DT-002:27, A4 :51; DT-099:59). |
| W6 | Closed | The check reads `apps/` and `packages/` only, and its fixture only by path (DT-020:27, A4 :45, fourth mutation :75). |
| W7 | Closed by deletion, moved | The gate is manual and no CI job. It refuses a shallow clone and refuses without the list (DT-002:29, A4). Every moving ticket names the gate run in its Test plan. Moved: the list does not exist and has no format (X5), and the workspace import is ungated (X6). |
| W8 | Closed | The text ceiling comes down to 170,000 B under a 7200 s maximum, with the job deadline a function of size (DT-095:41-42, :66, :68). Arithmetic recomputed above. Residual: kB and the "long side" claim (resolvable list). |
| W9 | Closed | The by-construction relations are listed as not checked (DT-095:76), and Must not is reworded (DT-095:108). Each listed relation can fail alone (above). |
| W10 | Closed by takeover | DT-061 owns `deadlines.ts`, `table.spec.ts` and `slices/pdf.ts` (DT-061:10, INDEX:40, DT-095:112). DT-061 itself not reviewed. |
| W11 | Appears closed | `correct(tx, jobId, text)` returns the replacements for the caller's fenced write (DT-080:33), and DT-057 keeps no list of fenced tables (DT-057:119). Wave 5 and 7, not reviewed in depth. |
| W12 | Closed | DT-094 owns `AGENTS.md` (DT-094:10, :23, :40), A2 checks the link and the routed paths (:54), INDEX:38. |
| W13 | Closed, moved | Mandatory one-line fragment (README:44, INDEX:29, DT-007:88), and DT-071 no longer allows other names. Moved: the one-line fragment fails DT-007 A6 (X1). |
| W14 | Not reviewed | DT-057, wave 5. INDEX:404 now claims a cooperative cancel within one heartbeat. |
| W15 | Closed for DT-020 | `narrowJobDeadline` stores the earlier moment and never throws (DT-020:31, A2 :41, mutations :67). DT-054's formula not reviewed. |
| W16 | Closed for DT-046 | One-line framework configuration allowed (DT-046 A1 :29). DT-076 not reviewed. |
| W17 | Not reviewed | DT-078, wave 4. |
| W18 | Closed by deletion, moved | Rounds after DT-002 lands are no repository file (INDEX:27, DT-002:25). Moved: the rounds that do enter break two rules (X4). |
| W19 | Wave-2 items closed | DT-003 A4 pending kinds (:33). DT-046 A4 scoped to the package (:35). DT-012 digest given (:45). DT-094 fragment first (:40) and volumes out of scope (:82). DT-095 Must not (:108). Later items: DT-030 no longer writes DT-001's test file. DT-041, DT-061, DT-080 and DT-096 not reviewed. |

## Not read, not checked

- **Read in full:** README, INDEX, DT-001, 002, 003, 005, 006, 007, 009, 011, 012, 013, 014, 015, 016, 019, 020, 037, 046, 094, 095, round-6.md, `.env.example`, and the brief's test procedure.
- **By grep only:** DT-008, 024, 030, 040, 045, 054, 057, 061, 063, 070, 071, 076, 078, 080, 098, 099; DECISIONS.md:43-52; the session notes and decision-log files for the deny list and `.env`.
- **Not read:** every other ticket, and rounds 1 to 5 beyond a count of their non-English lines and machine paths.
- **Not checked:**
  - whether the generated workspace already carries a Prisma error comparison under `apps/` (it would turn DT-020 A4 red); I did not see the workspace;
  - registry versions (no network);
  - Compose behaviour on versions older than v5.5.1;
  - whether `tools/**/*.spec.mjs` tests are run by anything in CI (DT-008).
- **Scratch files.** For the Compose experiments I wrote a few throwaway compose files through the shell into the session scratchpad. They are outside the repository, and the containers were removed by project name.
