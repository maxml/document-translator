Names of unrelated projects and local paths are replaced with neutral phrases.

# Backlog review, round 3

Scope: what round 3 changed. I compared each ticket with my round-2 snapshots. The PDF group (DT-014, 028, 030, 038, 039, 058, 059, 065) and the uploads and web group (DT-050, 052, 053, 054, 055, 056, 067, 041, 075, 004, 007) were read line by line. The dependency graph, the cut line and the hygiene checks were recomputed by script. The probe evidence was read in `research/09-pdf-probes/` (RESULTS.md, `scripts/lt_log_wrapper.py`, `out/p9probe-final/engine-out/*/requests.jsonl`) and in `research/02-pdf-translation/REPORT.md`.

Round 3 closed most of round 2. The fence is a real choke point, the cut line is closed, and the upload, inspector and terminal-event fixes hold. What is left is concentrated in the PDF path and in deadlines. The shipped deadline values cannot pass the start-up check the backlog requires. A string that repeats in a PDF starts the paid agent once per occurrence. The run reaper and the bridge both key on the job or item instead of the attempt.

## Findings, most severe first

### T1. Blocker. The shipped deadline values cannot pass `assertDeadlines`, so DT-057 A6 cannot go green and the worker refuses to start

DT-057 A6: "hold every deadline and lease ... with shipped defaults that pass `assertDeadlines`". Two of the relations in DT-057 Context cannot both hold with the shipped values.

**Relation 1, the bridge.** "the bridge timeout is longer than the claim lease plus the engine timeout with its retries plus the improvement budget of one block (provider timeout with retries, times the turn cap) and shorter than the PDF engine's translator timeout".
- With the defaults (lease 75 s, engine 30 s with one retry, provider 60 s with one retry, 6 turns), the bridge timeout must exceed 75 + 60 + 6 × 120 = 855 s.
- The engine's translator timeout is 60 s by default, 300 s at most. Source: `research/02-pdf-translation/REPORT.md` line 68, quoting `clitranslator.py`: "timeout 60 s by default, maximum 300" (translated from Ukrainian).
- So no bridge timeout satisfies the relation. Even without improvement, lease plus engine (135 s) is already above the 60 s default.
- DT-057 says "the engine's own limit is confirmed in DT-038". DT-038 has no acceptance line that measures or sets that limit. No start command passes a translator-timeout flag.

**Relation 2, the PDF run.** "the PDF run deadline is shorter than the handler deadline of `pdf-run`, which is no longer than the job deadline".
- The defaults: PDF run deadline 60 min, job deadline 60 min up to 200 pages.
- That requires 60 < handler ≤ 60, which is impossible.
- Even if the handler deadline is checked against the 120-minute job deadline, one fixed per-kind handler deadline of at most 120 min forces the run deadline under it. DT-059 open question then sets the run deadline at 60 min "sized for the page cap". But DT-059 also says 200 pages take "near half an hour", which puts 400 pages near an hour on the probe machine. DT-065 A6 requires 400 pages to finish "within the job deadline stated for that size" (120 min), so the run deadline kills the run first.

**Concrete failure.**
- DT-057 A6 is red on its first case ("the shipped defaults pass").
- If someone loosens the relation to get the worker started, the real engine times out the translator command after 60 s, while the bridge is still waiting on the memo lease or on a model call. What the engine then does with that paragraph was never probed. In CI, DT-039 A5 ("at least one agent call ... inside its bridge call") passes on the stand-in engine, which has no translator timeout. The nightly real-engine script `tools/e2e/pdf/run.sh` asserts pages and language only. So the brief's "LLM on the PDF path" claim is green in CI and silently absent or broken on the real engine.

**Smallest fix.**
1. **Probe.** Add a DT-014 A-line (the probe owns engine facts): `identity.sh` (or a new `translator-timeout.sh`) runs the engine with a translator command that sleeps past the timeout. It prints the effective default, the flag that raises it, its maximum, and what the engine does with the paragraph (untranslated, retried, or run aborted). Record 0023 states it.
2. **Bridge budget.** Replace "improvement budget of one block (... times the turn cap)" with a separate `bridgeImprovementBudget`, and require lease + engine with retries + bridgeImprovementBudget < bridge timeout < translator timeout. Ship the translator timeout at its measured maximum and pass it on the engine command line (DT-038 A5 start flags). With 300 s that leaves about 160 s, which is one model call with its retry. State in DT-039 and the README that a PDF block gets at most one improvement turn.
3. **Run deadlines.** Make the `pdf-run` handler deadline and the run deadline functions of the page count, matching the two job deadlines. Alternatively, ship run 55 / handler 58 / job 60 min for up to 200 pages and run 115 / handler 118 / job 120 min above.
4. **Test.** DT-057 A6 then asserts that the defaults pass and that the 400-page row has a run deadline above the measured 400-page time once DT-061 records it.

### T2. Major. A string that repeats in a PDF starts the improvement agent once per occurrence, concurrently: double billing and two `settled` successes for one logical call

**Evidence.** The engine sends repeated strings again within one run, and sends them concurrently at `--qps 8`. From the probe logs (`--ignore-cache`):
- `p3-whole`: 154 requests, 144 distinct; `{v1}({v2})` 7 times, `{v1}(1)` 4 times.
- `base-tables`: 145 requests, 132 distinct; `NIST AI 100-1` and `AI RMF 1.0` 3 times each.
- `NIST AI 100-1` is the header the engine answered as `NIST AI 100- 1 TIME` (the last word translated from Ukrainian) (RESULTS.md line 104), which is exactly the kind of block a detector flags.

**The gap.** DT-038 makes all occurrences one block (A7) and puts the engine stage behind the memo claim, so the engine is called once (A1). The post-engine steps have no single flight. DT-038 Context: "the stored block is looked up and, if it has an accepted text, answered; otherwise the engine stage ... then the acceptance check ... then the registered post-engine steps".

**Concrete failure.**
- Three concurrent requests for a flagged block all miss "accepted text". Two of them get `shared_call` from the memo and run the post-engine steps again.
- So the agent runs three times on the same block, under the same `HeldAttempt`. The fence passes all three because they are the current attempt.
- DT-018 gives them attempts 1, 2 and 3 of the logical call (job, block, `improve`, turn): three paid calls and three `settled` successes.
- The turn store key (job, block, turn index) receives three writes.
- DT-038 A1's test checks only the engine call count, so it stays green.

**Smallest fix.** DT-038:
- Add a per-block claim around the post-engine steps (the block row in an `improving` state with the holder's attempt, the same lease rule as the memo). A request that finds the block being improved waits for its accepted text, within the bridge timeout, and answers with it.
- New acceptance line: "a flagged string requested three times concurrently gives one agent run, one ledger pair per model call and three equal answers". Mutation: drop the block claim, and the test goes red with three `improve` reservations.

### T3. Major. The run reaper keys on the item, not the attempt, and runs only at worker start: a worker-only kill leaves the old engine child alive under the new delivery (S7 relocated), and the e2e mutation meant to prove it cannot go red

DT-059 A3: "When the worker starts, the system shall ask the supervisor to end, by token, every run left `requested` or `running` whose queue item is not held by a live delivery". DT-057 A3: the item reader says "held" while "the heartbeat of its holder is fresh and false within the expiry after the holder was killed".

**Failure path 1: worker-only kill** (`docker compose kill worker`, engine service up).
- The worker container restarts in seconds, and its start-up hook runs at once.
- The dead holder's heartbeat is still inside the 60 s expiry, so the reader says the item is held, and the old run is left alone.
- The hook never runs again. After the expiry the item is delivered to this worker, which requests a new run while the old child is still alive.
- The old child holds a slot until its 60-minute deadline.
- With a per-job secret (T4), the old child keeps calling the bridge, and its requests are served under the new attempt.

**Failure path 2: paused worker** (the DT-038 A8 situation).
- Worker B holds the same item id, so the reader says "held" for A's run, which is therefore never reaped.

**The e2e mutation is vacuous.**
- DT-065 Test plan: "Mutation for A1, third guard: remove the reaping hook of DT-059 in a patched copy; the script fails on `children=1`". A1 kills the whole stack. DT-059 Context: "When the service container itself restarts, its children die with it". So `children` is 0 with or without the hook, and the mutation survives.
- DT-065's third kill moment ("the earlier child holds the only slot ... holds only because the reap of DT-059 ends that child") therefore proves nothing about the reap.
- The same holds for DT-059 A7.

**Smallest fix.**
1. **The record.** The `runs` row records the retry count of the attempt that requested it (it already records the queue item).
2. **The choke point is the spawn.** Before the runner sends a spawn request for item X at attempt n, it ends, by token, every open run of X at a lower attempt, inside the same fenced write that commits the new `requested` row. The start-up hook stays for runs whose item is gone. The same rule applies to DT-054 checks and DT-032 fetches.
3. **The test.** Add a worker-only kill to `tools/e2e/pdf-runner/kill.sh` and to DT-065 A1: kill the worker only, keep the engine up, wait for re-delivery, and assert `children<=1` at every sample and the job finished. Change the third-guard mutation to read red on that run.

### T4. Major. Nobody owns the bridge's job secret or the registration of the handler's `HeldAttempt`; a per-job secret lets an orphan run write under the new attempt

DT-038 Context: "goes through `fencedWrite` of DT-057 with the `HeldAttempt` of that handler, which the bridge finds by the job secret". `grep -n secret` across the backlog finds this sentence and DT-038 A4 only.
- No ticket issues the secret, stores it, passes it to the engine child, or registers and deregisters the mapping from secret to `HeldAttempt`.
- DT-059's supervisor "knows nothing about PDF" and passes only the run token. DT-039 (the handler) has no line about it.

**Concrete failure.**
- If the secret is per job, the orphan child of T3 calls the restarted worker's bridge with the same secret, and its writes are accepted under the new attempt.
- If nobody registers the mapping, A8 cannot be built, and an executor will invent the mapping inside DT-038, whose `owns` does not include the handler.

**Smallest fix.**
- The secret is the run token of DT-059.
- New DT-039 line: the `pdf-run` handler registers token → (`HeldAttempt`, run id) in the bridge registry before the spawn request and removes it when the run ends. A bridge call with a token that is not registered, or that belongs to an ended or superseded run, is refused.
- Test: a call with the token of the previous run of the same job is refused after a re-delivery.
- DT-038 A4 then reads "without the token of a run in progress" instead of "without the secret issued for that job".

### T5. Major. The architecture check of DT-057 A8 is red on the design itself, and it misses two kinds of durable write

DT-057 A8: "If a file under `apps/worker/src/` or in a package a handler imports writes to the ledger, the memo, the units, blocks, turns, uploads or runs tables, or completes an item, through anything other than a `FencedTx` ... fail the architecture check".

**Legitimate writes the check fails on.** Each of these writes one of the listed tables without a `FencedTx`, by design:
- `apps/worker/src/pdf-runner/startup.ts` (DT-059 A3 marks `runs` rows);
- `apps/worker/src/file-checks/startup.ts` (DT-054 A5);
- the reap at the fetch timeout in DT-032;
- the supervisor's "mark the run as timed out" and "lost" (DT-059 A2);
- DT-029's `lookupOrClaim` and `release`, which write claim rows in the memo package, with "Hold a database lock or transaction open while the engine call is in flight" forbidden;
- the runtime under `apps/worker/src/runtime/`, which writes the delivery and failure counts on `units` (DT-020 Context).

Either the check is red on the tree, or an executor adds an exemption list that no acceptance line defines and no reviewer sees.

**Durable writes the check does not list.**
- `job_events` progress rows (DT-024 A5, DT-065 A4). A stale PDF handler keeps appending "strings answered" counts and a "run started again" event after it lost the item. The status page then shows two interleaved counts.
- File-store objects. DT-024 A7 "store the output through the file store": a stale `finalize` writes the output object at the job's key after the live attempt completed, so the bytes no longer match the completed job. The same applies to quarantine copy and rename for releases.

**Smallest fix.**
- DT-057 A8 names its allowlist in the ticket: claim and release in `packages/memo/src/claim.ts`, the reap modules by path, and the runtime counters. The fixture adds one unlisted write, which goes red.
- Add `job_events` to the fenced tables.
- Make output objects content-addressed (key = hash), with the pointer committed in the fenced completion. A stale put then creates an unreferenced object and changes nothing the job points to.
- Fix the INDEX trace row "Every write of the stale worker is refused" so it says which writes.

### T6. Major. Dependency gaps: three tickets cannot build their acceptance lines in their wave

- **DT-022.** `depends_on: [DT-018]`. A3: "each through `fencedWrite` under the `HeldAttempt` the caller passed". `fencedWrite` is DT-021 A5, which is not an ancestor. DT-018 A8 restricts the `FencedTx` constructor to "only `packages/queue` and this package's tests", so DT-022's own tests cannot even build one.
- **DT-029.** `depends_on: [DT-018, DT-020, DT-028]`. `store(tx, claim, text)` takes the `FencedTx`, and A4 tests a rolled-back fenced store. DT-021 is not an ancestor, and the constructor is closed to its tests too.
- **DT-068.** `depends_on: [DT-019, DT-022]`. A6 runs "two worker processes ... resumed with SIGCONT after the expiry". That needs the queue runtime, heartbeat and expiry of DT-021 and DT-057, and neither is an ancestor.

Found by script: tickets that name `fencedWrite`, `FencedTx` or the deadlines module without the owning ticket among their ancestors. DT-028 also names the deadlines module, but only through its composition root; that is harmless.

**Smallest fix.**
- Add DT-021 to DT-022 and DT-029, and DT-057 to DT-068.
- Or let DT-018 export a test-only constructor from a `testing` entry point that any package's tests may import. DT-068 still needs DT-057.

Recompute the waves afterwards. DT-068 and DT-080 move later.

### T7. Medium. The message-table check of DT-004 turns red for every later ticket that adds an error code, and none of those tickets may fix it (S16 relocated)

DT-004 A4: "an entry of the generated table that no prototype page shows, shall fail the check", with the test name "a code added through a fragment fails the check until a page shows it".
- DT-004 owns `docs/design/prototype/**`. Roughly twenty later tickets add a `<domain>.messages.json` fragment (DT-018, 021, 022, 024, 028, 030, 032, 050, 052, 053, 054, ...).
- Each of them regenerates `docs/design/messages.json` (DT-007 A7 forces that) and turns `docs/design/prototype/check.spec.mjs` red. Its own `owns` forbids it to add the page that would make it green.

**Smallest fix.** DT-004 A4 checks only the codes in `messages.draft.json`, which is DT-004's own file. Codes that arrive through fragments are checked where they are shown: DT-041 A3 already walks the generated catalogue, and DT-098 A8 compares built screens.

### T8. Medium. The relation "body deadline shorter than the upload receive lease" makes lease renewal dead code and caps every upload at under 60 s

DT-055 A2: "the body deadline is shorter than the upload receive lease", checked by DT-057 A6. The lease defaults to 60 s, renewed every 20 s. The server's request timeout covers the whole body.

**Concrete failure.**
- No upload may take longer than the lease, so renewal never matters.
- DT-050 A1's case "streams a body slower than the lease length and reads `lease_until` three times" cannot run under a configuration that passes `assertDeadlines`. It passes only with test values that the start-up check would refuse, which makes it vacuous.
- A 30 MB PDF over a 2 Mbit/s uplink takes about 120 s and is cut.

**Smallest fix.** Invert the relation for the body: header deadline < lease; body deadline unrelated to the lease and sized from the size cap at a stated minimum rate; renewal keeps the lease ahead. Alternatively, drop renewal and say uploads must finish within the body deadline. Either way, DT-050 A1's slow case must run with values that pass `assertDeadlines`.

### T9. Medium. `release` of a memo claim is not checked against the holder

DT-029 says "a store under a claim that was taken over is refused" (A6 tests it). For `release(claim)` it says only "gives the claim up with nothing stored".

**Concrete failure.**
- Holder A's engine call times out after its lease lapsed, and B has taken the claim. A calls `release`.
- If `release` deletes by key, B's claim is gone. A third waiter claims, which means a second engine call and a second ledger pair for one key, violating A5's property.

**Smallest fix.** `release` deletes only when the claim id matches. Add a case to A6: "a late release under a lapsed claim leaves the new holder's claim".

### T10. Medium. PDF recovery is proven only where it is cheap

**What is proven.** DT-065 A3: "five times during one PDF job ... on the three-page fixture". DT-065 A1 accepts "`succeeded` or ... `failed` with a code from the catalogue within the job deadline".

**What is not proven.**
- A kill late in a 200-page run (about 30 min on the probe machine) restarts the run from the start. The memo makes translation free, but the layout time is paid again.
- With a 60-minute job deadline, one kill after minute 30 fails the job, and A1 is still green.
- Nothing states this, and the brief's scenario is exactly "two users and one 200-page document" plus "kill and restart".

**Smallest fix.**
- DT-065 A5 adds one kill at 75 % of the 200-page run and prints the outcome and the total time.
- DT-070 states the measured worst case in the README ("a kill late in a 200-page PDF costs the layout time again; with the shipped deadline the job ...").
- If the result is `failed`, either raise the job deadline for that size or accept it in DECISIONS.md.

### T11. Minor. `members: 2` hard-codes one worker

DT-030 A3 prints `members: 2`. DT-038 Open question: "Two workers would each need to be a member of that network". No ticket states that the stack runs exactly one worker. The two-worker cases (DT-059 A3, DT-032 A4, DT-057 A2) run as processes in tests, not on this network.

Smallest fix: DT-030 Context and DT-070 state "one worker container in this version". The script prints members as engine + worker count.

### T12. Minor. DT-057 contradicts DT-021 on what pg-boss's complete accepts

DT-057 Open question: "A write refused in the window after the expiry moved an item to retry and before any other worker fetched it throws away finished work that the attempt form of complete alone would have accepted". DT-021 says that form filters `state='active' AND retry_count` (`completeJobsUpdate`). An item in `retry` is not `active`, so complete would refuse it too.

One of the two statements is wrong. DT-002 A6 observes the predicate first, so that run decides which. Reword the open question after it.

### T13. Minor. DT-058 A5 treats a comma as both a decimal point and a thousands separator

DT-058 A5: "treating a decimal comma as a decimal point and a space or a comma as a thousands separator".
- `1,500` in English is 1500. The same characters in a Ukrainian target are 1.5.
- An engine that turns `1.5` into `1,500`, or leaves `1,500` unchanged, is compared under whichever reading matches, or under neither.

Smallest fix: parse each side with the separators of its own language (source: comma = thousands; target uk: comma = decimal, space = thousands). Add test cases `1,500`→`1 500` (equal), `1.5`→`1,5` (equal), `1.5`→`1 500` (refused).

### T14. Minor. Small inaccuracies from the round-3 edits

- **DT-020, the trigger.** DT-020 A3 mutation: "update `jobs.state` with a plain statement as `app`; the pair test goes red because the trigger ... refuses nothing". That describes a test action, not a code mutation. A session mark any `app` code can set is not a choke point. Smallest fix: revoke `UPDATE (state)` from `app`, run the transition function as `SECURITY DEFINER`, and use the mutation "grant UPDATE on `jobs.state` to `app`", which turns the plain-update case red.
- **DT-063, on-call view.** DT-063 A4 lists "runs left in the running state" only. DT-059 now has `requested` leftovers too, so a run stuck in `requested` is invisible on call. Add `requested`.
- **DT-038, occurrence count.** A7 asserts equal block ids across two runs, but the count is incremented per request. A restarted run doubles it (7 becomes 14 for `{v1}({v2})`). Count per run id, or store the maximum.
- **Status counts.** The status resource counts flagged blocks once, while the output shows a kept-source block N times. See question 4.

## S1 to S20

| # | Status | Carrying line |
| --- | --- | --- |
| S1 guard only on completion | Closed; residue in T5 | DT-021 A5 "fail with `stale_attempt` naming the held attempt and the current one and commit nothing that `fn` wrote"; DT-018 A8 "`reserve` and `settle` shall accept only a `FencedTx`" |
| S2 probe variant-1 evidence void | Closed | DT-057 Context "no unique key stops it in either variant"; DT-002 A6 observes the attempt form first |
| S3 parts analysis and mutation set | Closed | DT-002 A6 five rows, the fifth green as `second fence`; DT-057 mutation table |
| S4 closed kind list, `pdf-run` policy | Closed | DT-018 A2 stage declaration with `onUnknownOutcome`, `unknown_stage`; DT-039 "the handler declares none of its own" |
| S5 lease > expiry | Closed as stated, moved to T1 | DT-029 "It is not tied to the queue expiry"; the new relations cannot be met by the defaults |
| S6 memo single flight vs ledger | Closed for the engine; moved to T2 (post-engine steps) and T9 (release) | DT-029 A5 "one `claimed` and every other with `hit` ... one engine call is made and one caller writes a ledger pair" |
| S7 unrecorded child | Closed for recording; moved to T3 (attempt-blind reap, vacuous e2e mutation) | DT-059 A1 "at no moment a child exists whose token has no committed row" |
| S8 upload recovery in the wrong process | Closed | DT-067 A1 reaper in `apps/api/src/upload-reaper/`, "with `worker_restarts=0` for the run `api-only`" (A7) |
| S9 cut line not closed | Closed | INDEX "It is closed: no ticket in it depends on a ticket outside it"; verified, question 5 |
| S10 no terminal event | Closed | DT-020 A3 "append one job event carrying the new state in the same transaction"; DT-044 A4 |
| S11 DT-075 A2 owner | Closed | DT-041 A2 shows stage and part when the event carries them |
| S12 PDF ledger subject | Closed; moved to T2 | DT-018 "`engine` on the PDF path: the bridged block id"; DT-038 A7 |
| S13 inspector precedence | Closed | DT-050 A4 "shall take the malicious verdict if any inspector returned one, and otherwise ... earliest in the declared order"; DT-052 A6, DT-053 A4 |
| S14 DT-099 working arrangement | Closed; the account name stays, the `gh repo edit` line is unchanged | DT-099 A7 "refuses to continue until the repository name is typed back" |
| S15 INDEX trace rows | Mostly closed; one row overstates (T5) | "Worker paused ... Every write of the stale worker is refused" |
| S16 messages.json stale | Closed for staleness; moved to T7 (ownership deadlock) | DT-007 A7 generator over fragments |
| S17 fetch child | Closed | DT-032 A2 recorded run with token; residue in T3 (same attempt-blind reap) |
| S18 Cyrillic `filename*` | Closed | DT-055 A6 three requests, three mutations |
| S19 two PDF passes | Replaced by the one-pass design; its risk moved to T1 | DT-039 "there are no ranges and no second pass" |
| S20 detection not in ledger | Closed | DT-024 A6 "as a call of the stage `detect` with its `reserved` and `settled` pair ... no second detection call" |

## Answers to the questions

### 1. S1 to S20

See the table above.

### 2. The fence

**What it covers, by type and by the architecture check.** Ledger `reserve` and `settle`, memo `store`, unit results, blocks, turns, upload verdict, state and audit rows (DT-050 A8), run state changes made by handlers (DT-059), the stored transcript (DT-032 A5), and completion. On those it is the only path.

**Durable writes that do not pass it:**

| Write | Judgement |
| --- | --- |
| Memo claims (`lookupOrClaim`) | Deliberate and safe: they carry the holder's item and attempt and a lease, and a re-delivered item takes the claim over at once. |
| Memo `release` | A hole: T9. |
| `job_events` progress rows | A hole, cosmetic but user-visible: T5. |
| Terminal events | Safe: written by the transition function inside the handler's fenced transaction. |
| Unit counters (delivery and failure counts) | Deliberate: written by the runtime, which is not a handler. They collide with the A8 wording: T5. |
| Run rows from start-up reaps and supervisor deadline marks | Deliberate, but attempt-blind: T3. They also collide with A8: T5. |
| Upload rows from the API reaper | Judged below. |
| Storage objects (output put, release copy and rename, quarantine delete) | A hole for the output object: T5. The release copy is safe because DT-050 A2 compares sha-256. Deleting bytes of a rejected upload is idempotent. |

**The API upload reaper.** It is sound for what it owns.
- A `receiving` row has no queue item, so there is no attempt to fence on.
- A conditional `UPDATE ... WHERE state='receiving' AND lease_until < now()` under the row lock is the right guard.
- The dead-item close in DT-067 A6 acts only when the item is dead, so no holder can race it.

Two gaps:
- The receive side's final transition (`receiving` to `quarantined`) is not stated as conditional on the row still being `receiving` with its own lease. A request that resumes after the reaper closed its row could revive it or leave an orphan file. DT-067 A7 counts orphans only in kill runs.
- T8 makes the lease moot anyway.

Smallest fix: DT-050 A1 adds "the move out of `receiving` updates only a row still in `receiving`; a request whose row was closed gets an error and leaves no file".

**A write refused after expiry, before any refetch.** What it costs depends on the call:
- Engine work: nothing but a redo.
- A paid call: the answer that was paid for is discarded, and the stage then runs outcome-unknown, i.e. one more paid attempt counted against the cap. That is double billing.
- A PDF run: refusing one bridge write leaves the engine without an answer, and the whole run (up to an hour of layout time) is repeated.

The window needs a stall longer than expiry minus heartbeat (45 s), so it bites on a loaded machine and never on a kill: a killed process writes nothing. The brief's kill-and-restart test is unaffected.

"Refuse" is the right default:
- It keeps the rule one sentence at the choke point.
- The alternative buys nothing as long as DT-021 is right that complete filters `state='active'` (T12).
- In the sub-window where the expiry time has passed but the supervisor has not yet moved the item, the state is still `active` at the same count, and `fencedWrite` accepts. That is correct.

DT-061 should count `stale_attempt` refusals per run so the open question's trigger ("if the load test shows such refusals") has a number.

### 3. What round 3 moved

| Claimed movement | Verdict |
| --- | --- |
| Scanner outage delays every rejection, including plainly corrupt files | Confirmed and deliberate (DT-050, third open question). The cost: during a scanner outage, a corrupt file ends `checking_delayed`, then after 15 min `abandoned`, and never gets its specific code. DT-098 A5 runs "with every inspector healthy", so the procedure is unaffected, provided the procedure waits for the scanner's readiness check (DT-052 A7) after `up`. The argument (a slow scanner must not let a file dodge the malicious verdict) is sound. |
| PDF improvement in the bridge depends on the translator timeout | Confirmed, and worse: T1. No acceptance line requires a model call to fit inside that timeout on the real engine. CI uses a stand-in with no timeout. What the engine does when the timeout fires was never probed. |
| Five kills only on three pages, deadlines 60 and 120 min | Confirmed: T10. Also the 60-minute run deadline against 400 pages: T1. |
| PDF progress with no total | Confirmed (DT-065 Test plan, DT-040 A4, DT-041 A2). Acceptable: the engine gives no count, and the count of strings answered is honest. |
| Two workers vs "exactly two members" | Confirmed, latent: T11. |
| Bridge needs the handler's held attempt, nothing registers it | Confirmed, plus the per-job-secret hole: T4. |
| Trigger on `jobs.state` | No ticket was found that writes `jobs.state` directly. DT-024, DT-039 and DT-044 all go through the transition function. The trigger is weaker than claimed: T14. |
| Memo depends on the ledger | Fine as a dependency (DT-029 → DT-018). The real gap is DT-021: T6. |

Not in the list: T2, T3, T5, T6, T7, T8, T9 and T12–T14.

### 4. The S12 objection: equal strings are one block and one logical call

The stdin claim is supported:
- `research/02-pdf-translation/REPORT.md` quotes `clitranslator.py`: "Input text is always provided via stdin".
- The probe wrapper reads only `sys.stdin` and its own environment.
- DT-014 A8 now makes the probe print "what a translator command receives besides the text", which is the right gate.

Equal strings do arrive several times per run (counts in T2), and concurrently.

One ledger pair for N occurrences is acceptable for the engine stage. The translation of equal text is equal, and the placeholders (`{v1}` meaning different formulas in different occurrences) are restored by the engine per occurrence, so sharing the translation is correct.

User-visible effect when the block is flagged or failed:
- `kept_source`: every one of the N occurrences shows the source text.
- An improvement applies to all N.
- The status resource counts it once, so `flagged`/`improved_blocks` under-report the visible effect by N−1. A run header repeated on every page is the typical case.
- State "blocks, not occurrences" in the status and README, or also expose the occurrence sum.

The real problem the objection hides is the post-engine single flight (T2).

### 5. "Runs after" and the cut line, recomputed

Script: `cut.py`, in the scratchpad `r3` folder.

- **The first list.** The INDEX first list has 60 tickets, all `proposed`. Its closure under `depends_on` from the brief rows plus DT-067, DT-098 and DT-099 is exactly those 60: none missing, none extra. Every "Needed by" claim names a real dependency.
- **With "Runs after" edges** (DT-063: DT-052; DT-070: 7 tickets; DT-071: DT-062 and "every other ticket outside the first list"; DT-098: 15 tickets), the closure is all 75 scheduled tickets. So the first list is closed only because those edges are not dependencies. That is the stated convention, and I accept it, given that each conditional ticket states its cut forms.
- **Per-cut statements.**
  - DT-070 lists a cut form for each of its 7 tickets.
  - DT-098 lists DT-052, 053, 032, 048, 069, 081, 082 and 006. DT-003, 009, 011, 026, 051, 056 and 062 have no cut form there, but none of them changes a DT-098 step: the README check of DT-070 carries them, and A6 fails a described-but-cut feature by design.
  - DT-071 covers DT-062, 032, 052 and 053 explicitly, and the rest through A2's generic entry.
  - DT-063 covers DT-052. I found no reference to another second-list ticket in DT-063.
- **Coverage against the brief.** Nothing the brief requires sits outside the first list. The malware scan and the account block (DT-052, DT-053) are a project rule, not a brief rule, and the cut form says so.
- **Items not required by the brief.** Every first-list item is either a brief row or "Needed by". The weakest are DT-004 ("Needed by DT-041") and DT-019 ("Needed by DT-042"): real dependencies, but cheap to argue. They stay.
- **Graph checks.** The 14-ticket critical path is unchanged in shape: DT-001 → 020 → 018 → 021 → 045 → 024 → 038 → 039 → 065 → 061 → 071 → 070 → 098 → 099. No owns overlap between tickets that can run in parallel. T6 will lengthen paths through DT-068.

### 6. DT-099 A4 and A7

**A7** gates the visibility change on two things:
- the verdict ("When the verdict line reads `Verdict: ready`");
- a human action ("refuses to continue until the repository name is typed back at an interactive prompt").

The test proves the stub is not called without both, and a mutation removes the confirmation. No working arrangement is described. The sentence "A4 and A7 carry the wording they were first published with" and "the owner has confirmed it" are gone.

**A4** no longer uses the "before submission" grep.

**The `gh repo edit` line** is unchanged, character for character: `gh repo edit maxml/document-translator --visibility public --accept-visibility-change-consequences` (old line 117, now line 44). The account name therefore stays in DT-099 A5–A7, the only file that names it.

### 7. Hygiene, by script over the 80 files plus INDEX and README

The search covered em and en dashes, "Owner decision", owner wording, model and agent names, account names, machine paths, merge and approve wording, tracker names, TODO markers and first-person future.

- **Clean:** no em or en dashes; no "Owner decision", model names, names of other projects, the task tracker or a local folder; no "author's machine".
- **Hits, all acceptable:**
  - "Claude" (12) is always "Claude Code" as the brief names the client.
  - `/home/` (3) appears only inside grep commands that forbid it.
  - "the owner" (3) is ownership in the sense of an account owning a job, plus a "channel owner's sign-in" in DT-033.
  - "merge" (6) is page merging in DT-014 plus one CI merge question in DT-047.
  - "TODO" (5) is the `TODO(placeholder)` marker itself.
  - "we will" (1) is a brief quotation.
- **Owns:** every ticket that adds a catalogue file also owns its `.messages.json` fragment.

### 8. Anything new and wrong

T2, T3 (the vacuous mutation), T5, T6, T7, T8, T9, T12, T13 and T14.

## Checked and found sound

- The `FencedTx` type split: DT-018 declares it; only DT-021 can construct it, apart from tests.
- The completion predicate: one affected row, observed by DT-002 A6 before it is relied on.
- The stage registry and `unknown_stage`.
- `text_source` on units, and the shared-call rule writing no ledger row (DT-018, DT-024 A2 with three cases, including a caller killed by recorded pid).
- Detection in the ledger.
- The transition function owning the terminal event, and DT-044 A4 inserting no event itself.
- DT-050:
  - inspector precedence;
  - the reject order (verdict, delete, state, port);
  - the scanner-down policy and its stated cost;
  - stale inspection refused.
- DT-067: the API reaper, the dead-item close and the four A1 cases with three mutations.
- DT-052 A6 with the real built-in inspector, and DT-053 A4.
- DT-055 A6 with three header cases and three mutations.
- DT-028 A8 response check with the exact probe lines, matching RESULTS.md (8 of 572, three source lines).
- DT-014 numbers against RESULTS.md (96 of 98, the `{vN}` shape, the telemetry host, ranges at about twice the time).
- DT-030 pins by digest.
- DT-059 A1 record-before-spawn, with three kill points.
- DT-032 on the same run rule.
- DT-080 and DT-081 turn replay with fenced turn stores.
- DT-068's attribution of the policy to the stage.
- DT-099 A7.
- DT-070, DT-071 and DT-098 cut forms.
- The kill trace rows other than the one in T5.

## Not read

- DT-001–013, 015–017, 019, 025, 033–035, 037, 046, 048, 060, 061, 069 and 082. They were unchanged or not on the list. DT-004, 007 and 056 were read only at their changed lines.
- The full text of DT-040, 042–045, 047, 049, 051, 062, 064, 066, 072 and 074 beyond their diffs.
- The pg-boss 12.41.0 source. The `completeJobsUpdate` predicate is still unverified by me; DT-002 A6 is where it gets observed.
- The engine's translator timeout. I relied on the earlier report's quote of `clitranslator.py` and did not re-read the upstream file.

## Is it safe to start?

Yes for the first waves (DT-001, 002, 007, 020, 018 and the investigations), with three edits made first, because they change the schedule or would make CI red for other tickets:
- **T6:** add DT-021 to DT-022 and DT-029, and DT-057 to DT-068, or open a test entry point for `FencedTx`.
- **T7:** DT-004 A4 checks only its own draft codes.
- **T4:** give the bridge token and `HeldAttempt` registration an owning line in DT-039.

Fix in the backlog before their owning ticket starts, not inside it, because each changes acceptance lines in several tickets:
- **T1** before DT-057: the relations and defaults, plus a DT-014 probe line for the translator timeout.
- **T2** before DT-038.
- **T3** before DT-059: attempt-keyed runs, the reap at spawn, the worker-only kill run.
- **T5** before DT-057: the A8 allowlist and the fenced events.
- **T8** before DT-050 and DT-055.

Can be fixed inside the owning ticket: T9 (DT-029), T10 (DT-065), T11 (DT-030), T12 (after DT-002 A6 runs), T13 (DT-058) and T14.
