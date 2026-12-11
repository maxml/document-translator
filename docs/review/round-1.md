Names of unrelated projects and local paths are replaced with neutral phrases.

Hostile review of docs/backlog (61 tickets, INDEX.md, README.md). I read all 61 ticket files in full, plus the brief, JOURNAL decisions 1 to 39, every research ADJUDICATION.jsonl, 07-probes/REPORT.md and 10-data-probes/RESULTS.md. I wrote no files. I verified the dependency graph and the ownership overlaps with a script that parses the front matter, and I ran two acceptance commands as written.

# Findings, most severe first

## R1. Blocker. A unit killed in the middle of an engine call can never finish (DT-021 A5, DT-024 A4, DT-022, DT-018 A1)
- **The conflict.**
  - DT-021 A5: "If a handler starts a unit whose call has a `reserved` event and no `settled` event, then the system shall skip the external call, route the unit to the outcome-unknown policy hook".
  - DT-024 A4: "after a kill ... it shall send only the units that have no `settled` event".
  - So for a unit killed mid-call (reserved, not settled), DT-021 says skip the call and DT-024 says send it.
- **No policy owner for engine calls.** The policy hook belongs to DT-022, and DT-022 says the gateway "serves the stages `improve` ... and `chat` ... and nothing else". The engine stage has no outcome-unknown policy at all.
- **A resend cannot even reserve.** DT-018 A1 refuses a second `reserved` for the same call id. DT-021's Must not forbids catching that unique violation.
- **What fails.** `docker compose kill` lands most likely during an engine call, since that is most of the wall time. After the restart, the unit is skipped or refused on every attempt until it is dead, and the job ends `failed`. DT-047 A1 expects `succeeded`, so it will be flaky or red. The brief's step 5 fails.
- **Smallest fix.** DT-024 owns the engine-stage policy. Engine calls are free and memoized, so the policy is "resend". It needs an acceptance line: kill between `reserved` and `settled` of an engine call, and the ledger then shows the abandoned attempt plus one new reserved/settled pair for the same logical call. The mutation is: skip the resend, and the test goes red on the deadline. DT-021 A5 must be scoped to paid stages. The ledger identity has to change too (see R2).

## R2. Blocker. Deriving the ledger call id from the call's content breaks retries and repeated text (DT-018 Context, DT-018 A1, DT-022 A2/A6, DT-024 A4)
- **The design.** DT-018: "A call is identified by a call id derived deterministically from the job, the stage ... and the content of the call", unique per `(call id, event)`.
- **How it breaks.**
  - (a) DT-022 A2 "retry once" and A6 "apply the configured policy ... count the retry against the per-document cap" both need a second `reserved` for the same content. DT-018 A1 refuses it.
  - (b) An engine 5xx gets settled with an error status. DT-024 A4 then never resends that unit, because a `settled` row exists. A transient fault becomes permanent.
  - (c) Two units in one document with identical text, such as repeated table rows grouped per row (the DT-023 default) or repeated captions, produce the same call id. If the ledger is reserved before the memo is consulted (the order is never stated), the second unit hits a unique violation, its retries run out and it ends dead. This is exactly the "same paragraph twice" case the brief names.
- **Fix.** The call id is (job, unit or block id, stage, attempt). The "already settled?" lookup is by logical call: the same tuple without the attempt, and only a successful status counts. DT-024 states that memo lookup precedes reservation. Add a DT-018 test for two units with equal text in one job, and a DT-024 test that an engine 5xx followed by a retry ends settled once with success.

## R3. Blocker. The stale-worker guard is not an acceptance criterion, and its only mutation is vacuous (DT-021 A4, DT-002 A5)
- **The lines.**
  - DT-021 A4: "If a worker resumes after its unit expired and was completed by another worker, then the system shall refuse its completion". Mutation: "remove the check that the job is still active for this attempt".
  - DT-002 A5 states the same single variant.
- **Why the mutation stays green.** RESULTS.md Probe A shows that variant 1 (B already completed) is stopped by the unique ledger key alone: "none (mutation) | ... all pass: the unique key covers this variant". All five red assertions were in variant 2, where B has fetched but not completed and A steals the job. Variant 2 is in no ticket.
- **The guard is not stated anywhere.** The three-part guard appears in no acceptance line: `SELECT ... FOR UPDATE` on `pgboss.job`; `state = 'active'` and `retry_count` equal to the fetched retryCount; `complete({id, retryCount})` with `affected === 1`, otherwise roll back. DT-021 defers it "per ADR 0004", and its open question gives a weaker default.
- **What fails.** A paused or slow worker completes a unit that another worker is still processing. The job output and the ledger disagree, and B's work is thrown away. The test suite stays green.
- **Fix.** Rewrite DT-021 A4 to cover both variants and name the three parts. Add three mutations, one per part (the probe never tested the parts one at a time), and require that each one turns variant 2 red. Make the same change to DT-002 A5 wording.

## R4. Blocker. Queue granularity and long work are undefined, and restarts use up retry attempts (DT-021, DT-024 A1, DT-030, DT-039)
- **Granularity is undefined.** DT-021 speaks of "a unit held by a worker". DT-024 A1 says "When a job is fetched from the queue, the system shall take the released file through ... the units". No ticket says whether a queue item is one unit or one document, or who finalizes the output when the last unit completes before write-back.
- **Expiry versus long work.** The expiry default is 60 s. The PDF run deadline is 30 min (DT-030), and multi-unit documents also exceed a minute. Heartbeat appears only as an open question ("expiry 60 s with heartbeat for long calls"), and the probes list `heartbeatSeconds` as not tested. DT-021 A7 compares only the provider and engine timeouts with the expiry. It never compares the PDF deadline or the whole-document run.
- **Restarts count as failures.** Each expiry and each SIGTERM "release" (DT-021 A8; pg-boss `fail` increments `retry_count`) uses one of the 3 attempts.
- **What fails.**
  - Any PDF over about a minute is re-delivered to a second worker while the first is still running. That means two engine containers, the guard throws one result away, and this repeats until the job is dead.
  - A reviewer who restarts the stack three times during one large job gets `failed`.
- **Fix.**
  - DT-021 decides the granularity in an acceptance line, including a finalize step owned by a named ticket.
  - Add an acceptance line: "a handler alive for 3× expiry is not re-delivered", with the mutation "remove heartbeat".
  - Add an acceptance line: "re-delivery caused by expiry or shutdown does not consume failure attempts" (or a separate counter).
  - Extend DT-021 A7 to compare the PDF deadline against the expiry and heartbeat.

## R5. Blocker. The Agents SDK requirement (HR-3) is in no acceptance line, and the ownership pushes the executor away from it (DT-080, DT-022)
- **The SDK is never required.** DT-080 names `@openai/agents` only in Context. A2 lists tools, A6 a turn limit. Nothing requires the loop to be the SDK's Agent and Runner.
- **The ownership blocks it.** DT-022 Must not: "Call the provider SDK from any package other than this one". DT-080 `must_not_touch: [packages/llm/**]`. No ticket owns an Agents SDK `ModelProvider` that delegates to the gateway (reserve, settle, idempotency header, cap).
- **What fails.** The natural executor path is a hand-written loop over the gateway, and the brief's hard requirement fails. The alternative is an SDK run on its default OpenAI client, which bypasses the ledger, the cap and DT-022 A5.
- **Fix.**
  - DT-022: "the package exports an Agents SDK model provider; a run of an `@openai/agents` Agent with one tool through it writes one reserved/settled pair per model call". Add an architecture test that `packages/improve` imports `@openai/agents`.
  - DT-080 A2: "registered on an `@openai/agents` Agent and executed by its Runner".
  - Correct INDEX row HR-3.

## R6. Major. DT-080 A7 resume after a kill passes only because the fake is deterministic
- **The line.** DT-080 A7: "resume the stage without repeating any settled call".
- **Why it is vacuous.** Agent turn N's input contains the model's earlier outputs. With the real provider, a resumed run does not reproduce the same content, so content-derived call ids (R2) never match and every turn is paid again. With the scripted fake the test passes.
- **Fix.** Persist each completed turn (input items and output) keyed by (job, block, turn index). The call id comes from that key. The test's fake returns different text for a repeated input, and the assertion is that no settled turn is re-requested.

## R7. Major. In the MVP format (PDF), the LLM may never run
- **The lines.**
  - DT-039 A7: "Where the improvement stage (DT-080) is present". DT-039 `depends_on` does not include DT-080.
  - The two-pass replay exists only in an open question.
  - DT-080 A1 sends only flagged blocks, so a clean document makes zero model calls.
  - The glossary is out of scope for PDF in DT-038, and DT-026 never mentions PDF.
- **What fails.** A reviewer uploads a PDF with a key and sees $0 of model cost and no model involvement. MVP-2 reads as not met, and decision 5's improvement stage is absent from the MVP flow.
- **Fix.**
  - DT-039 depends on DT-080, A7 becomes unconditional, and the two passes become an acceptance line.
  - A fixture with a planted flagged block proves at least one agent call on the PDF path.
  - The status shows "improved by the model: N blocks".
  - DT-026 or DT-039 states that the glossary is applied to PDF.

## R8. Major. Per-run sibling containers need the Docker socket and leave orphans after a kill (DT-030, DT-054)
- **The design.** The runner "shall stop the container by the container id recorded at start" (DT-030 A5, DT-054 A5). Containers are started per run by the worker.
- **What that implies.**
  - `docker.sock` is mounted into the worker. That is host root, which undercuts the security story, and Docker Desktop, rootless and Podman setups break "works anywhere".
  - The recorded ids live in the memory of a process that `docker compose kill` destroys. Sibling containers are outside the compose project, so they survive.
  - After a restart nobody kills them. That breaks the owner rule "kill only by a recorded id", leaks 4 GiB per PDF container, and leaves them calling a bridge that no longer exists.
- **Fix.** ADR 0021 decides socket versus long-lived sandbox services, as an acceptance line. Recorded ids and start times are persisted in the database, and worker start-up reaps them. The DT-039 and DT-047 kill scripts assert that zero containers from the previous run remain.

## R9. Major. Cross-process single-flight in the memo contradicts its own Must not (DT-029)
- **The conflict.** DT-029 A5 requires "fifty identical requests across two processes make one engine call". Must not: "Hold a database lock or transaction open while the engine call is in flight".
- **What fails.** Without a lock, single-flight needs a claim row. A claimer killed mid-call leaves the claim, and every later identical request waits forever. The brief says "nothing should hang forever".
- **Fix.** The claim row has a lease shorter than the queue expiry. New test: kill the claimer, and a second request proceeds within the lease.

## R10. Major. A kill at the right moment lets a malicious uploader escape the block (DT-050 vs DT-053)
- **The conflict.**
  - DT-050 A4: delete the bytes first, then write `rejected` and call the port.
  - DT-050 A8: recovery "finishes or abandons" open rows, and an abandoned upload carries "no penalty for the account".
  - DT-053 A1 expects that a kill between deletion and the transaction "ends, after recovery, with the upload `rejected` and the account blocked once". DT-053 `must_not_touch: [packages/quarantine/**]`.
- **What fails.** With no durable verdict, recovery abandons the upload and decision 9 is defeated.
- **Fix.** DT-050 persists the verdict before deletion. Recovery of a row with a malicious verdict completes the rejection and calls the port. That test is owned by DT-050, and DT-053 A1 depends on it.

## R11. Major. Decision 9 is narrowed by carve-outs, and the result for the antivirus test file is undefined (DT-052 A3, A6; DT-053 A4)
- **The carve-outs.** DT-052 A3 adds conditions the decision did not prescribe: "outside the heuristic and potentially-unwanted classes, a second scan ... agrees, and the sha-256 is absent from the reviewed-hash allowlist". The owner rejected "block only on confirmed" (journal, rejected list) and kept blocking plus the broken-versus-malicious distinction.
- **The antivirus test file (EICAR) is undefined.** It is a named, non-heuristic signature, so A3 makes it malicious. A6 rejects it with `test_file_detected`. DT-053 A4 blocks only on a "malicious verdict". The account state after EICAR is decided by no acceptance line, and DT-062 defers it to open questions.
- **Why it matters.** Reviewers "feed it the edge cases" and will likely upload EICAR. A blocked reviewer account mid-review, with lifting available only through admin API routes, is a real risk.
- **Fix.** Get the owner's ruling before DT-052 starts. Write the EICAR account state as an acceptance line, and have the README say how a block is lifted (the admin environment variables and the route).

## R12. Major. Decision 23 is only in Context for DECISIONS.md and only partly in the README (DT-071, DT-070 A5)
- **Decision 23.** The 429 refusals are "an argument for our own engine, ... in a visible place (README and DECISIONS.md)".
- **What the tickets carry.** DT-071 A3 (seven headings) and A4 (four risks) omit it. It appears only in DT-071 Context. DT-070 A5 requires only "the observed refusals". DT-015's test plan says DT-071 checks it, and DT-071 does not.
- **Fix.** Add it as a DT-071 A3 heading, and add to DT-070 A5 the sentence that links the refusals to running our own engine.

## R13. Major. Decision 18 ("write PROMPTS and DECISIONS from day one") is blocked by the ownership
- **The problem.** Only DT-071 (wave 9) owns PROMPTS.md and DECISIONS.md. DT-001 and DT-070 must not touch them, and no other ticket owns them. Nothing can grow them during waves 1 to 8, so DT-071 reconstructs them at the end.
- **Fix.** Each ticket owns `docs/decisions/DT-NNN.md` and `docs/prompts/DT-NNN.md`, and the two files are generated from these fragments, the same way the other generated files are.

## R14. Major. Decision 33 is narrowed: five records have no probe to reproduce
- **Decision 33.** Every ADR rests on a reproducible run, and "because it was in the starter is no reason".
- **The gap.** DT-005 owns probe directories only for http-adapter, mcp-guard, sse-resume and chrf. DT-002 owns none for 0003. Records 0003, 0006, 0009, 0012 and 0015 have no owned probe. The checker in DT-002 A2 is satisfied by any existing script path. Two of these, 0012 (Nx) and 0009 (sessions), are exactly the choices carried over from the starter.
- **Fix.** Add a probe directory for each record, or get the owner to waive decision 33 for them explicitly, given the deadline.

## R15. Major. Decision 27 is only in Context, and DT-040 A2's mutation is vacuous
- **Decision 27.** `@nestjs/storage` (DT-017), `@nestjs/idempotency` (DT-040) and `@nestjs/mcp` (DT-042) appear only in Context.
- **The vacuous mutation.** DT-040's mutation "remove the idempotency interceptor ... goes red with two jobs" cannot go red. DT-045 A4 deduplicates the same key at the database, so one job still exists.
- **Fix.** Add architecture tests that each named package is used. Make the DT-040 test spy on `submitTranslation`: with the interceptor it is called once, and without it twice.

## R16. Major. The decision 24 deviation for PDF is not declared, and the PDF adapter test is undefined
- **Not declared.** DT-071 A3 has no heading saying that PDF extraction and layout happen inside the engine and that the internal structure is a sidecar built from bridged strings.
- **Undefined test.** DT-039 A1: "passes the parts of the DT-036 conformance suite that apply". The subset is unnamed, so the test can be made empty.
- **Unstable block identity.** DT-038 A7 stores bridged strings "in request order". The PDF engine issues translation requests concurrently, so the order and the ids are unstable across the kill-restart and the second pass.
- **Fix.** Add an eighth DT-071 heading. Name the conformance cases explicitly. Key bridged blocks by the engine's own string identity or by a text hash plus page.

## R17. Major. DT-055 A1 measures bytes at the wrong place
- **The line.** "prints `bytes_read` at or under the cap" uses an application metric that the handler increments.
- **Why it misses the defect.** The 04 F2 defect is that the adapter keeps reading the socket below the handler. An application-level counter cannot see those bytes, so the test passes with the defect present.
- **Fix.** Measure `socket.bytesRead` at the connection, or the bytes the client managed to write before the reset, from the client side.

## R18. Major. Missing dependency edges, and the stated critical path is wrong
- **Missing edges.**
  - DT-030, DT-038 and DT-039 use ADR 0023 but do not depend on DT-014. DT-030 cannot pin an engine that has not been chosen.
  - DT-032 uses ADR 0018 but does not depend on DT-011.
  - DT-042 uses ADR 0008 (DT-005), and its A7 compares with REST, so it needs DT-040. DT-040 and DT-042 sit in the same wave.
  - DT-024 uses `ReleasedFile` and the request shape from DT-045, but has no edge and sits in the same wave as DT-045.
  - DT-063 (wave 5): A2 checks the scanner (DT-052, wave 7), A4 needs the admin role (DT-043), A1 needs engine calls and job creation (DT-028, DT-040).
  - DT-062 asserts the blocking policy but does not depend on DT-053.
  - DT-070's Must not ("a number that DECISIONS.md does not carry") needs DT-071, with no edge.
- **The critical path.** INDEX gives "DT-061, DT-071, DT-070", but DT-071 to DT-070 is not an edge in the files. The graph's real longest path is DT-001, DT-020, DT-018, DT-021, DT-045, DT-040, DT-044, DT-047, DT-072, DT-070, DT-099 (11 tickets). The PDF path is 10.
- **Fix.** Add the edges, then recompute the waves.

## R19. Major. Undeclared shared files collide (the overlap gate only saw declared `owns`)
- **packages/intake** (owned by DT-045) must be edited by:
  - DT-050, which "replaces the body of that constructor";
  - DT-032, to lift the YouTube `unsupported_type` refusal;
  - DT-026, to add the glossary field to `request.ts`;
  - DT-031, to add `getOutput as`.
  DT-032 and DT-050 are both in wave 6.
- **apps/worker/src/main.ts.** DT-021 owns it and says "No later ticket edits" it. Yet DT-050 A8 (recovery at start), DT-063 A7 (worker health), DT-038 (the bridge listener) and DT-022 A7 (start check) all need start-up hooks. No barrel for start-up hooks exists.
- **apps/api/src/jobs.** DT-031 needs it for `?as=`, and DT-055 needs it for the upload route. DT-055 must not touch it, and DT-055 also tests a separate `apps/api/src/uploads` route, so there would be two upload routes.
- **packages/translate.** DT-080 needs its post-engine hook for detector-flagged blocks (the DT-024 hook only receives check failures) and must not touch it. DT-026 needs it for post-correction.
- **compose/volumes.yml.** DT-050 needs the quarantine volume, and DT-017 owns the file.
- **apps/web.** DT-082 must place its panel on DT-041's job page, and DT-048 needs the navigation or layout. Both are in wave 9.
- **No config slice for the unit maximum and ratio thresholds.** DT-012 A3, DT-023 and DT-024 refer to them, and no ticket owns the slice.
- **DT-042 A1 says "expose three tools".** DT-026 adds a fourth.
- **Fix.** Add barrels for worker start-up hooks and for request-field extensions, and assign each of these files to one owner.

## R20. Major. pg-boss creates its own schema, but the application role cannot run DDL (DT-020 A6, DT-021)
- **The conflict.** pg-boss creates and migrates its schema at `start()`, and DT-020 A6 refuses DDL for `app`. The probes say "Not tested: the pg-boss schema privileges for the application role". DT-021 puts the queue schema out of scope.
- **What fails.** The first start fails, or someone quietly widens the role.
- **Fix.** DT-021 acceptance: the migrator installs the pg-boss schema, the runtime uses `migrate: false`, and the worker connected as `app` starts.

## R21. Major. The walking skeleton has no uploads table
- **The gap.** DT-045 A2 refuses "an upload that belongs to another account", which needs an uploads table. DT-020 creates only jobs, documents, blocks, units and job_events. The uploads schema arrives with DT-050 (wave 6), which is not in DT-047's dependency chain.
- **Fix.** Move a minimal `uploads` table into DT-045 (or DT-020), and let DT-050 extend it.

## R22. Major. A SIGKILL during a write leaves a partial file at its final key (DT-017)
- **The gap.** DT-017 A5 cleans up only "If a put stream ends early or fails". After a SIGKILL nobody cleans up, and "stat" then describes incomplete bytes. Nothing requires writing to a temporary name and renaming.
- **Fix.** Put writes to a temporary name, fsyncs, then renames. Add an acceptance line: SIGKILL in the middle of a put leaves nothing at the key.

## R23. Major. No ticket builds the engine fake container
- **The gap.** DT-047 A5 ("with the engine fake container") and the DT-041 and DT-042 runs against the compose stack depend on it. DT-028 A8 exports only an in-process fake.
- **Fix.** Assign it to DT-028, with a compose override file.

## R24. Major. "MCP from the README alone" has gaps
- **No token step.** DT-042 A8's three steps start at "add the server with the token header". How a token is obtained without the web UI is in no acceptance line. INDEX claims "creates a token with one command", and DT-048 is marked `if time`.
- **Bearer tokens on REST.** Accepting a bearer token on the REST upload route (which DT-042 A7 needs) exists only as a DT-049 open question.
- **Protocol era.** DT-042 A6 allows the newer protocol era to be "untested". The probe exercised only the 2025-06-18 handshake, and a clean, current Claude Code may negotiate the newer era. That would be found only in DT-099, the last ticket.
- **Fix.** Make the token command step 0 of A8. Turn the DT-049 open question into an acceptance line. Move one live Claude Code run into DT-042.

## R25. Major. No acceptance line uploads a PDF through the web interface (MVP-1, How We Test step 3)
- **The gap.** DT-041 A7 is Markdown. DT-039 A2 goes through REST. Only the manual DT-099 A3 does it.
- **Fix.** Make DT-041 A7 (or a new A9) a PDF upload through the browser, with the engine stand-in.

## R26. Major. DT-041 A1 fails by construction, and some prototype screens have no builder
- **The line.** DT-041 A1 "fails when a prototype screen has no built counterpart".
- **Why it fails.** The prototype inventory (DT-004) includes history, tokens, glossary, chat, admin views and the on-call view. DT-041 builds only auth, translate and job. The admin and on-call screens are built by nobody: DT-053, DT-063 and DT-048 all say API only. Yet DT-099 A12 opens every screen listed in `screens.json`.
- **Fix.** `screens.json` gets an owner and a status per screen. DT-041 A1 filters by owner. Drop the admin screens or assign them.

## R27. Major. INDEX requirement rows cite lines that do not say what the table claims
| Row | Cited line | What the line actually says |
| --- | --- | --- |
| MVP-1 | DT-041 A7 | Markdown upload, not PDF |
| HR-3 | DT-080 A2, A3 | Nothing about the Agents SDK |
| EV-2c (support) | DT-021 A3 | A kill test, not concurrency |
| EV-2e3 | DT-054 A2 | A 300000-page refusal; no line handles a 400-page PDF (only open questions in DT-054 and DT-061) |
| EV-2e6 | DT-028 A5 | Refuses an unsupported pair, not "a pair handled badly"; DT-060 A8 is an offline report with no runtime behaviour |
| HT-3 | DT-039 A2 | Goes through REST, not the web UI |
| HT-4, BS-2 | DT-042 A6, A8 | A scripted official client with no token step, not a clean editor |

INDEX also cites "the step 'set our OpenAI API key' of the brief's test procedure". No such step exists in the brief.

The questions the architect did not map:
- **Question 2 ("how do you make it fast, before and after").** Only DT-061 A2, which compares concurrency 1 against the chosen value, and its bound is self-set. The memo benefit is a count in DT-047, not a timing. Partial.
- **Question 3 (agent versus an expensive `if`).** DT-070 A2 (the `agent-placement` section) and DT-080 A1 ("a block with no flag shall cause no model call"). Met as a document check only.
- **Question 4 (MCP tool surface).** DT-042 A1 (three tools), its Must not ("a tool per REST route"), and DT-005 A6 (`tool-surface`). Met.
- **Question 6 (unsupported, corrupt or enormous file).** DT-036 A8, DT-045 A5, DT-054 A1/A2/A6 and DT-055 A1. Met, except the 400-page case in the table above.
- **"Question 8".** The brief has only seven questions. If it means How We Test step 8 ("read the code, then talk it through"), no ticket is needed.

## R28. Major. Schedule: deadline 2026-12-12 against 56 scheduled tickets in 11 waves
There is no cut line. The kill-and-restart proof (DT-047) lands in wave 8 of 11.

**Too large for one sitting, and how to split:**
- DT-001: skeleton, compose and health / generators and barrels / CI with the network block.
- DT-002 (six ADRs, six probes): queue and ledger / data access and test runner / storage.
- DT-005 (nine ADRs).
- DT-013: three ADRs and the attack plan.
- DT-021, DT-024, DT-030, DT-039, DT-042, DT-050 and DT-022: eight items each, split along the A-groups.
- DT-004: about 10 screens with every state, plus an owner review on DT-041's path.
- DT-099: L, against the backlog README's own rule "L ... split it".

**Cut with least loss:**
- DT-081 and DT-082. Decision 5 says where the model is used, not that chat ships, and decision 14 leaves scope to the owner.
- DT-048, if a token command is added (R24).
- DT-003, with a Mermaid diagram in the README instead.
- DT-063: trim A3 and A5.

**`if time` and `owner` markings I disagree with:**
- **DT-062 is not `if time`.** Its A2 is the 05 F7 adjudicated proof of layering ("a test runs the file attack corpus through each door").
- **DT-011 is not `if time`.** DT-032 consumes ADR 0018.
- **DT-014 is `brief`, not `owner`.** DT-030 cannot pin an engine without it.
- **DT-031 is effectively `brief`.** DT-072, which is `brief`, depends on it. Or rebase DT-072 A3 on an uploaded SRT so it drops the DT-032 edge.

**To unblock the skeleton earlier:** DT-047 A1 (kill the worker) does not need DT-044. Split A2 off so the skeleton proof lands in wave 7.

## R29. Major. "Works anywhere": resource footprint and arm64 are only open questions (DT-001)
- **The risk.** The stack is LibreTranslate with baked models, the PDF engine at a 4 GiB limit, ClamAV with baked signatures, the parser sandbox, Postgres, api, worker and web. That likely needs more than 8 GB of RAM and a long first build. Reviewers on Apple Silicon may get amd64-only images under emulation, or no image at all.
- **Fix.** Add an acceptance line: the README states the measured RAM, disk and first-build time. DT-006 checks that every image has a multi-arch manifest.

## R30. Major. The starter fallback in DT-001's Open questions overrides decision 31
- **The conflict.** DT-001 Open questions: "if the upgrade is late, the project is generated from the starter as it is and upgraded inside this ticket". That is the alternative the owner rejected in decision 31.
- **Fix.** Delete the fallback, or escalate it to the owner.

## R31. Minor. The plain-clone criterion carves out failure (DT-001 A3, DT-030 A8)
- **The line.** "Either start ... or stop the build within 10 seconds".
- **Why it should be tighter.** Nothing at build time reads submodule content (the image is pulled by digest, and archify is a documentation tool), so a plain clone can be required to start. The "stop" branch lets the brief's "Fresh git clone works" fail.
- **Fix.** Require start, and keep the message only as a guard.

## R32. Minor. Commands that fail as written (verified)
- DT-010 A1: `grep -l "depends_on:.*DT-010" docs/backlog/DT-*.md` prints DT-010's own file, because A1 contains the pattern.
- DT-001 A8: `git grep -e "/home/"` matches DT-001, DT-003 and DT-099 themselves. DT-099 A9 has the same problem.
- DT-071 A8 and DT-099 A6: grepping for "before submission" will flag legitimate final prose.
- **Fix.** Exclude docs/backlog from these greps, and use a dedicated placeholder marker.

## R33. Minor, but the owner asked for it explicitly. Public-repository hygiene
- **The work plan leaks.** Decision 38 says the work plan goes "NOT in GitHub and public files" (translated from the original, which is in Ukrainian). Yet:
  - INDEX line 5: "merging is the owner's action".
  - The backlog README: "Only the owner moves a ticket to `ready`".
  - DT-004 A7 publishes `docs/design/review.md` with the owner's review.
  - DT-099 Context describes "a fresh agent on ... Claude Opus" and the owner confirming.
  - "The owner has seen this default and has not ruled on it" appears six times.
- **References that resolve nowhere.** "Owner decision N" is cited throughout, pointing at a journal the public cannot see. "Tracker" is mentioned as a concept in DT-070 and DT-071 (decision 11).
- **Clean on the other checks.** No em or en dashes, no bold labels, no non-English text and no hard-wrapped paragraphs in the backlog. The only non-ASCII character is the arrow.

## R34. Minor. Stale and loose items
- DT-002 and DT-005 still say the probes are "still running", but RESULTS.md exists.
- DT-061 A2's bound is set after the first run, so it is self-referential. Its A1 mutation tests a summary field, not the arrival model.
- Cross-domain foreign key (DT-043 on `jobs.account_id`) versus DT-020 A8's undefined directory order: alphabetically "accounts" runs before the core tables.
- DT-024 A7 has no outcome for an `undetermined` detection, the gap in decision 36's auto-fill.
- DT-001 A7 runs the test step with the network blocked, while the integration tests start Postgres, engine, scanner and sandbox images. Pre-pulling is needed.
- No required acceptance line exercises the real provider once. The key is still pending in the journal, and DT-022 A5, DT-051 A6 and DT-060 are all optional or manual.
- DT-025 and DT-033 are deferred by the architect. Decisions 22 and 26 say "separate ticket", not "deferred", and decision 14 leaves scope to the owner.

# Kill and restart, traced across tickets
| Situation at the kill | Owner and outcome |
| --- | --- |
| Upload being received | DT-050 A1/A8 owns recovery, which runs at worker start. Before DT-050 lands, a partial file stays at its key (R22) and there is no uploads table (R21). |
| Unit queued | Durable, owned by DT-045 A6 and DT-021 A2. Sound. |
| Unit mid-engine-call | No owner, and DT-021 and DT-024 contradict each other (R1, R2). |
| Unit mid-LLM-call | DT-022 A6 owns the policy. But the retry cannot reserve (R2), and nothing ties the ledger expiry (DT-018 A5) to the queue re-delivery time, so a re-fetched unit can find a call that is not yet "outcome_unknown" and has no defined handling. Agent resume is vacuous (R6). |
| Unit finished but not reported | settled and completion are atomic (DT-021 A2), which is sound. Finalizing the document after the last unit has no owner (R4). |
| PDF run in flight | DT-039 A4 owns it, but the containers are orphaned (R8) and the run is re-delivered at expiry (R4). |
| Inspection in the sandbox or scanner | Orphaned containers (R8). The block can be escaped (R10). |
| Memo claim in flight | A waiter can hang (R9). |

The stale-worker guard with its mutation is absent (R3).

# Checked and found sound
- **Ledger and data model.** DT-018 A2 and A3: role privileges and a cap under a row lock, each with a real mutation. DT-020 A2 to A7: constraints, the transition table, gapless sequence numbers, the DDL refusal.
- **Progress stream.** DT-044 replay from the database, with two mutations (05 F11).
- **Memo key and engine pinning.** DT-029 length-prefixed key and whitespace split (01 F6). DT-028 digest and baked models (01 F4) and the scoped determinism wording (01 F3).
- **Formats.** DT-036 port and conformance suite, hostile parser caps.
- **Glossary.** DT-026 carries decision 20 whole: list or file, `#` comments, hint, whole word of 4 or more characters, threshold 0.7, exactly one single-word term, ambiguous cases and phrases left alone, the replacements list.
- **Source language (decision 36).** In acceptance on both doors: DT-041 A1, DT-042 A1, DT-040 A8, DT-045 A3, DT-024 A7.
- **YouTube link path.** DT-032 implements 03 F1, F3, F4, F6 and F9. Decisions 21, 25 and 32 are handled in DT-070 A5, DT-032 A3 and DT-035.
- **File checks.** DT-054 implements 04 F7 and F8 and 02 F6. DT-050 write order and hash binding (04 F3). DT-052 closed outcome set (04 F5).
- **MCP door.** DT-042 implements 07 F4, F5 and F6. DT-049 token hash, entropy and no logging (07 F8).
- **Wording rulings.** DT-015 (01 F3, F9, F10, F12), DT-014 (02 F4, F5, F7, F9 to F11), DT-046 (06).
- **Decisions 10 and 15** are in acceptance (DT-071 A3, DT-060 A2).
- **Graph.** No cycles. Every `depends_on` id exists. DT-099's `depends_on` equals exactly the 55 scheduled tickets. No two tickets in the same wave declare overlapping `owns`; every declared overlap is nested and sequential.

# Not read
research/08-adapter-probe, research/09-pdf-probes, factcheck.sh, and the REPORT files of research packages 01 to 06 (I read only their ADJUDICATION files). The contents of PROMPTS.md and DECISIONS.md were only grepped for placeholders.
