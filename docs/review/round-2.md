Names of unrelated projects and local paths are replaced with neutral phrases.

# Backlog review, round 2 (hostile re-review)

Scope: all 80 ticket files, INDEX.md and README.md in `document-translator/docs/backlog/` at 131cd66, plus the probe code in `research/10-data-probes/a-stale-worker/` (`probe.mjs`, `settle.mjs`, `worker-a.mjs`, `run-output.txt`). Graph, waves, critical path, cut-line closure and `owns` overlaps were recomputed by a script over the front matter. Question asked per fix: what did it move.

## Findings

### S1. Blocker. The stale-worker guard covers only the completion transaction, and model calls and bridged strings settle outside it

- DT-057 Context: "all inside the one transaction that writes `settled` and completes the item". DT-057 Must not: "Complete an item or write `settled` outside the guarded transaction".
- DT-068 Context: "the stale-worker guard of DT-057 makes sure the earlier holder can no longer settle".
- DT-022 A3 writes `settled` after each request. DT-080 stores each turn "in the transaction that settles its call", and DT-081 does the same. DT-038 A1 writes one pair per bridged string inside the long `pdf-run` handler.

These are mid-handler transactions, many per item. None of them locks the queue row or checks the fetched attempt.

Failure: worker A is paused in the middle of an `improve` or chat item and resumes after B has taken the item and applied the outcome-unknown policy. A then writes `settled` for its own attempt (a different attempt number, so the key does not stop it), and stores the turn under (job, block, turn index). That turn store either collides with B's or overwrites it.

R3 was closed for single-call engine items only. It moved into every multi-call handler, which means every paid stage and the PDF path. DT-068's stated guarantee is false, and DT-080 A7 and DT-068 A4 never run variant 2 of the paused worker.

Smallest fix: make the guard a property of `settle` itself. Every `settle` (and every turn or block store tied to it) takes the item's fetched attempt token, locks the queue row and checks state and retry count in its own transaction. The choke point is the ledger's settle function or the gateway, not the completion function. Add a test to DT-068: variant 2 with A paused between turn 2 and turn 3. Assert that A's late `settled` and turn store are refused and B's turn stands.

### S2. Blocker. The fix for R2 (attempt-numbered call ids) voids the evidence for variant 1 of the stale worker

- DT-002 Context: "The unique ledger key alone stopped the stale worker only in the first situation."
- DT-057 Context: "When the other worker has already completed, the unique ledger key alone stops the stale one."

The probe's ledger is `unique (unit_id, event)` (`probe.mjs` line 19). In `run-output.txt` line 123, A is refused by `ledger_unit_id_event_key`.

DT-018 now keys on logical call + attempt + event. Stale A writes `settled` for attempt 1 while B wrote attempt 2, so no unique violation occurs. Without the guard, A commits (in `run-output.txt` lines 101 and 112, a complete on a completed job returns `affected: 0` without throwing). The ledger then holds two success `settled` rows for one logical call. That turns DT-072 A2 ("at most one settled event with a success status per unit and stage") and DT-073 A1 red in a paused-worker run, and the evidence no longer covers the case.

Smallest fix:
- Strike the "key alone" sentence from both Contexts.
- DT-002 A6 reruns the stale-worker probe on the DT-018 ledger schema.
- DT-057 A2's first case asserts that the guard, not the key, refuses variant 1. Its mutation removes the state check together with the affected-row check and goes red with two success settles.

### S3. Blocker. The guard's parts are not each pinnable as written, and DT-002 A6 cannot pass as written

DT-002 A6: "prints three rows, each with at least one red assertion".

My reading of the parts:
- L is the row lock.
- C is the pre-check of state active and retry count equal, before the ledger insert.
- K is the attempt-aware complete plus the read of affected rows.

**Under L, C and K test the same row version.** The architect is right that removing K alone leaves the suite green. This holds only if pg-boss's attempt-aware complete filters on state active and retry count. That is unprobed: the probe ran the attempt-aware complete only against an already-completed job (`s1-complete-by-attempt`), never against an active job at a higher attempt (variant 2). The pg-boss source was not available to check.

**C removed alone, with K present, is also safe.** The ledger insert rolls back when K sees 0 rows. So the property stays green, and DT-057's mutation for C goes red only on "statement capture... no ledger insert". That is a mechanism assertion, not a property.

**L removed alone is also safe.** K refuses in the interleaved case. What goes red is "not handed to another worker while a settle transaction is open", which is really a liveness and waste property: B redoes the work.

**K is the only part that is sufficient for safety on its own.** C is a second fence whose observable effect is the named error, and L buys liveness. C is also stricter than K in one window: after expiry has moved the job to `retry` and before any refetch, C refuses a settle that K would accept, which throws away finished work.

So DT-002 A6 is unsatisfiable without a vacuous assertion. The DT-002 Open question already allows the record to state "which part is a second fence", but A6's command line forbids saying so.

Mutation set such that no part can be deleted with the suite green, and nothing redundant is claimed:

1. Remove C and K together, with L kept. Variants 1 and 2 go red on the property: a second success `settled`, or the job completed by A.
2. Remove L and K together. The interleaved case goes red on the property: A's `settled` is committed while the job is active at B's attempt.
3. Remove C alone. Red on an observable output: the refusal must carry the code `stale_attempt` naming both attempts. Assert the code the caller and the logs see, not the captured SQL.
4. Remove L alone. Red on a liveness property in the interleaved case: delivery count 1 and one engine call. A settle that began before the expiry is not redone.
5. Remove K alone. Green, and stated in record 0004 and in DT-057 as "second fence under the lock, kept because the library reports a stale attempt silently". Do not claim it is pinned by a single mutation.

Change DT-002 A6 to print five rows (four red, one documented green) and to run variant 2 with the attempt-aware complete first, so that K's predicate is observed.

### S4. Blocker. The closed list of queue item kinds excludes three handlers, and `pdf-run` must declare two policies

DT-021 A3: "accept the item kinds `prepare`, `unit`, `pdf-run` and `finalize` and no other". Handlers that need a kind outside that list:
- DT-032 A4: the fetch is "a queue item with a singleton key".
- DT-050: it owns `apps/worker/src/inspect-upload/**`, a worker handler for inspection.
- DT-081 A1: "run the turn on the queue". A chat turn is not "exactly one unit and one stage".

Each of those tickets would need to edit `packages/queue/**`, which DT-021 owns and DT-024 must not touch. None of them owns it.

Separately, DT-021 A5 makes a handler export "a stage, a policy". The `pdf-run` handler of DT-039 makes engine calls (policy: resend) and, between the passes, `improve` calls (policy: outcome-unknown) inside one item. DT-039 A4 says the post-engine steps run "on those blocks", and nothing makes them separate `unit` items on the PDF path.

Smallest fix: make the item kind an extension point, a `kind` exported by `handler.ts` and discovered by the barrel, with the kinds test walking the barrel. Make the policy a property of the ledger stage of each call, not of the handler. Alternatively, DT-039 runs the `improve` step as its own `unit` items between two `pdf-run` items.

### S5. Major. The default deadlines contradict each other, and nothing owns the relation between the start-up checks

- DT-029 A6: the lease must be shorter than the queue expiry. DT-029 Open question: lease = "the engine timeout with its one retry plus a margin".
- DT-028: the engine timeout is 30 s, and A4 allows one retry. DT-057: the default expiry is 60 s.
- Result: lease ≥ 60 s + margin > 60 s. The memo start-up check refuses to start the worker on the shipped defaults.
- DT-038 A6: the bridge timeout must be under the PDF engine's translator timeout. But a bridged string can wait on a memo claim for up to the lease, which is longer than either.
- DT-022 A5 compares a single provider call with "the deadline the paid stages declare", while an `improve` item is up to 6 turns per block times several blocks.

The four checks (DT-022 A5, DT-029 A6, DT-038 A6, DT-057 A6) each compare two numbers, and none of them knows the others.

Smallest fix: DT-057 owns one start-up check over all of the inequalities. DT-028, DT-029, DT-022 and DT-038 declare their values to it through their start-up hooks. Add a test that the shipped default configuration passes that check. That test fails today.

### S6. Major. Memo single flight and the ledger order cannot both hold

- DT-024 A2: lookup the memo, then reserve, then call, "so that two units with equal text in one job both complete with one engine call and one ledger pair".
- DT-029 A6: a waiter that outlives the lease "take[s] the claim over ... and make[s] the call".

There are two readings:
- If the single flight sits in the lookup (before reserve), the waiter that takes over makes an engine call with no `reserved` row. That breaks "every engine call is in the ledger" (DT-024 Context).
- If it sits in the call (after reserve), the second equal unit reserves and settles a pair for a call it never made. That breaks "one ledger pair" in DT-024 A2.

This is R9 moved, not closed.

Smallest fix: state it in DT-029. A takeover returns "miss, you hold the claim" to the caller, and the caller reserves and then calls. Waiters that receive a stored result write no ledger rows. Pin it with DT-024's two-process test plus a killed claimer.

### S7. Major. A child left unrecorded holds the only engine slot for the full deadline, and the two reapers disagree

DT-059 Test plan: "a worker killed between the supervisor's answer and the commit of the row leaves a child with no record; ... that child ends at its deadline". The defaults are 1 slot and a 30 min deadline (DT-059 Open questions).

The restarted job cannot start a run until that child dies. DT-065 A1 requires the job to finish "within the job deadline", which defaults to 30 min for 200 pages, so it fails.

DT-059 A3 reaps only runs "whose queue item is no longer held by a live delivery". DT-054 A5 reaps "every check left running by its record" with no such condition. With two workers, a restart of one kills the other's live checks.

Smallest fix:
- Write the `runs` row (state `requested`, run id) before the request.
- The supervisor tags the child with that run id. The supervisor is the child's parent and holds its handle, so this is not a search.
- At start, reap by run id, including `requested` rows.
- Give DT-054 A5 the same live-delivery condition as DT-059 A3.

The reaping-with-two-workers concern the architect listed is real. It depends on a liveness signal that DT-002 A7 has yet to probe.

### S8. Major. Upload recovery runs in the wrong process and cannot tell a live upload from a dead one

DT-067 A1: "When the worker starts, the system shall ... finish or abandon every upload row left in a non-terminal state and delete partial files".

Rows in `receiving` belong to the API process:
- After an API-only kill, they stay open until some worker restarts.
- A worker-only restart abandons uploads that the live API is still streaming, and deletes their temporary files.
- With two workers, `inspecting` rows of the other worker are reset.

INDEX line 205 claims that without DT-067, open uploads "are not closed until the next upload". No line implements that.

Smallest fix: the API start-up hook closes its own `receiving` rows. Worker recovery touches only rows whose owner is not alive, using a lease column renewed by the receiver and the inspector. Correct INDEX line 205.

### S9. Major. The cut line is not closed under dependencies and is not honest against the brief

Recomputed from the files:
- DT-070 depends on second-list tickets DT-003, 009, 011, 052, 053, 062, 063.
- DT-071 depends on DT-062.
- DT-098 depends on 17 second-list tickets.

The 58 cannot ship as listed. INDEX line 197 says a cut ticket "is removed from the `depends_on`", but DT-070 A2 (diagrams from DT-003), A5 (scanner and block statements) and DT-071's numbers from DT-062 are acceptance text, not only dependencies.

In the 58 but not required by the brief (project decisions or internal tooling): DT-004, DT-007, DT-008, DT-002, DT-009-type records (DT-005, 013, 016, 019, 037 as records), DT-029, DT-031 (Markdown is the second format, and SRT is our own criterion 3), DT-043, DT-044 (polling would meet "feedback"), DT-049, DT-050 (decision 9), DT-074. INDEX line 199's sentence "Without any one of these a hard requirement, a step of the brief's test procedure or a required number is missing" is false for these.

Outside the 58 but required:
- DT-067: once DT-050 ships, a kill during inspection leaves rows open forever, against "nothing should hang forever".
- DT-063: the brief evaluates observability and asks the 3am question.
- DT-062 is marked `brief` in its own EP-07 table and sits in the second list.

Smallest fix:
- Move DT-067 and DT-063 into the must list.
- Rewrite DT-070 A2/A5 and DT-071 A1 so that each statement is conditional on its ticket having shipped, or move DT-003, 009, 011, 052, 053, 062 in.
- Reword line 199 to "must ship to pass the brief and the project's own decisions", and mark which is which.

### S10. Major. Markdown jobs and failed jobs never write a terminal event

- DT-044 A4: "When the job reaches a terminal state, the system shall send one terminal event and close the stream".
- DT-073 A2: "the state in the last event shall equal the state of the status resource".

Only DT-039 A6 (PDF) mentions a terminal event. DT-024 A5 writes events per unit only. DT-024 A7 (`finalize`) and DT-057 A4 (a dead unit failing the job) write none. A Markdown stream therefore never closes, and DT-073 A2 compares "running" with `succeeded`.

Smallest fix: DT-020 A3's transition function appends the job event in the same transaction for every state change. That is the choke point, and a test over all 49 pairs pins it.

### S11. Major. DT-075 A2 has no product owner

DT-075 A2: "show in the browser the stage and the part being processed from the event stream". DT-075 adds no product code ("a failure found here is fixed in the ticket that owns the code"). But DT-041 A2 shows only "state, units done and total", and no ticket requires the web page to render pass and part. The MVP-adjacent line is red by construction.

Smallest fix: add to DT-041 A2 "and the stage and part fields when the event carries them", with a component test.

### S12. Major. There is no ledger subject identity for PDF strings

- DT-018 Context: "The subject id is the unit id for the stage `engine`".
- A PDF job has no units (DT-039).
- DT-065 A1 relies on "the settled lookup before the engine call in the PDF path", whose logical call key is undefined.

R1 and R16 are closed for Markdown and moved to PDF.

Smallest fix: DT-018 defines the subject for `engine` as the unit id or the bridged block id (the key of DT-038 A7: text hash, page, occurrence), with a test that two equal strings on different pages are two logical calls.

### S13. Major. The precedence between inspectors decides whether an account is blocked, and it is undefined

DT-052 A6 requires `test_file_detected` and a block for the test string "inside an archive". The built-in inspector of DT-050 rejects an archive with `unsupported_type`, which per DT-053 A4 must not block.

DT-050 A3 says when to release, but not whether every inspector runs before a rejection is committed, or which verdict wins. DT-056 A2 demands "exactly one expected code" per case. The same file can block or not block depending on the order in which inspectors finish.

Smallest fix: DT-050 runs every applicable inspector to a verdict, and a malicious verdict takes precedence over every other reject code. Add a test with an archive containing the test string.

### S14. Minor. DT-099 still describes the working arrangement and names a personal account

- DT-099 line 25: "A4 and A7 carry the wording they were first published with."
- DT-099 A7: "Only when the verdict is ready and the owner has confirmed it".
- `gh repo edit maxml/document-translator ...` and the clone URL name the account.

What the two lines should become, keeping a human gate without describing who works how:

- **A4:** "The system shall hold in the assembled PROMPTS.md at least three rejected or corrected AI outputs, and in DECISIONS.md the cuts, the trade-offs and what three more weeks would add, with no unfinished marker. → command: `node tools/docs-check/complete.mjs` exits 0 and `grep -n "TODO(placeholder)" PROMPTS.md DECISIONS.md` prints nothing". Drop the "before submission" grep. It matches finished prose, and DT-071 A8 exists only to keep that grep passable.
- **A7:** "When the verdict line reads `Verdict: ready`, the system shall make the repository public only through `docs/audit/publish.sh`, which prints the verdict line and refuses to continue until the repository name is typed back at an interactive prompt, and shall then verify visibility. → command: `gh repo view --json visibility,url` (run in the clone, so the repository comes from `origin`) prints `PUBLIC`, and an anonymous `git clone` of that url succeeds." The typed confirmation is the human gate, and nothing says whose.
- Delete Context line 25.

Also soften "the author's machine" (DT-098 line 23). It is harmless, but it is the only remaining reference to a person.

### S15. Minor. INDEX trace rows that the cited lines do not support

- "Unit finished, completion not committed: Settled row, memo entry and completion commit or roll back together | DT-021 A2". DT-021 A2 names the queued item, the `settled` row and the unit state. The memo entry is written by the memo function outside any transaction (DT-029 Must not: "Hold a database lock or transaction open while the engine call is in flight").
- "Worker paused ... refused in both variants, with nothing written | DT-057 A2". This is true only for completion; see S1.
- "Upload being received ... start-up closes open rows". DT-067 A1 is the worker's start-up and is a second-list ticket; see S8. DT-067 A3 is about recovery being rerun, not about receiving.
- No row covers `prepare` queued or running. DT-024 A1 covers it, but the table omits it.
- No row covers an API-only kill during a stream for a Markdown job (S10).

### S16. Minor. The message table of the prototype goes stale when tickets add error codes

DT-004 A4 covers "every error code the tickets name". `docs/design/messages.json` is owned by DT-004 (`docs/design/**`). Later tickets that add codes (DT-052, 054, 032, 081, ...) cannot edit it, and the check is not part of `tools/gen/all.mjs --check`. DT-098 A8 then compares built screens with a stale table. The architect listed this; it is still open.

Smallest fix: generate `messages.json` from per-domain message fragments next to `packages/shared-types/src/errors/<domain>.ts`, and run its check in DT-007 A7.

### S17. Minor. The process model of the fetch child (DT-032) is undefined

DT-032 A2 says "stop the child by the process id and start time recorded at spawn". The tool runs in `services/transcript-fetch`, another container, and there is no supervisor, no `runs` row and no reap at start. A worker kill mid-fetch leaves the child running until its timeout. This is a second-list ticket.

Smallest fix: reuse the supervisor and `runs` rule of DT-059.

### S18. Minor. The Cyrillic file name criterion has a known mechanism, and the test misses the case that breaks it

DT-055 A6 has a known fix: busboy decodes `filename=` as latin1, which is a lossless byte mapping, so re-decoding latin1 to UTF-8 recovers the name. The risk is double-decoding a name that arrived as RFC 5987 `filename*=UTF-8''...`, which busboy already decodes correctly.

Smallest fix: A6 asserts both header forms.

### S19. Minor, acknowledged. Two PDF passes against the deadline

Pass two sends nothing to the translation engine (DT-039 A4) but runs the layout engine twice. With 1 slot and a 30 min deadline for 200 pages (DT-065 A5), there is no measured number before DT-061, which depends on DT-065. Memory is unaffected because runs are sequential.

This is open by design. DT-039 Open question accepts it, and DT-065 A5 is the gate. The fallback ("improvement inside the bridge call") is not owned by any ticket.

### S20. Minor. Detection calls are not in the ledger

DT-024 A6 detection is an engine call with no reserve and no settle, and it repeats on every redelivery of `prepare`. This contradicts "every engine call is in the ledger" (DT-024 Context). The cost is zero, but the count in DT-047 A1 ("zero engine requests after the restart") would include it if the kill lands in `prepare`.

Smallest fix: record detection as a logical call (job, job id, `detect`).

## Kill and restart, re-traced

| State at kill | Who recovers, by which line | What the user sees | Verdict |
| --- | --- | --- | --- |
| Upload being received | DT-017 A6 (no file at the key); DT-045 A5 (row first); DT-067 A1 at worker start | Upload fails; the client must retry; the row stays open after an API-only kill | Moved, S8 |
| `prepare` queued | DT-045 A6, DT-021 A2 | Job queued, then proceeds | Closed |
| `prepare` running | Redelivery; DT-024 A1 (one set of units) | Progress resumes | Closed, except detection (S20) |
| Unit item queued | DT-021 A2 | Nothing | Closed |
| Unit mid-engine call | DT-024 A3, DT-018 A5, DT-047 A2 | Resumes; one extra attempt in the ledger | Closed for Markdown; moved for PDF (S12) |
| Unit mid-paid call | DT-068 A4 (outcome unknown once), DT-080 A7 | Resumes; at most one repeat, within the cap | Open for the paused-worker variant (S1) |
| Agent between turns | DT-080 A7 replay | Same final text | Closed for kill; open for pause (S1) |
| Unit settled, completion not committed | DT-021 A2 rolls back the item, `settled` and unit state; the memo row survives (harmless hit) | Unit re-run from the memo, no engine call | Closed; INDEX row misstated (S15) |
| Last unit done, `finalize` not enqueued | DT-021 A4 (same transaction) | Nothing | Closed |
| `finalize` enqueued | DT-021 A2 | Nothing | Closed |
| `finalize` running | DT-024 A7, DT-039 A6 (idempotent) | Done after redelivery; no terminal event for Markdown | Moved, S10 |
| `pdf-run` with child | DT-059 A1/A3/A7, DT-065 A1/A3 | Resumes per ADR 0023; may stall for the deadline if the child is unrecorded | Moved, S7 |
| Inspection in sandbox | DT-054 A5 reap, DT-067 A1/A6 | Upload re-inspected or `checking_delayed` | Moved: reap without liveness, S7/S8; DT-067 is second-list, S9 |
| Scanner call | DT-052 A2 (no verdict), DT-067 recovery | `checking_delayed`, then re-scan | Closed, given DT-067 ships |
| Memo claim in flight | DT-029 A6 lease | Delay up to the lease | Closed in mechanism; defaults refuse to start (S5); ledger order (S6) |
| Event-stream client | DT-044 A2/A3, DT-073 A2 | Replay with no gap; stream never closes for Markdown | Moved, S10 |

Specific checks:
- **Two units with equal text:** DT-018 A6 holds at the ledger. The stage's "one engine call and one ledger pair" depends on the unresolved single-flight placement (S6).
- **Transient 5xx then retry:** DT-028 A4 retries once inside the attempt, DT-022 A2 makes a new attempt per retry, and DT-024 A3 covers the second case. Closed. Note that each error-settled attempt is counted as a handler failure toward the maximum of 3, which DT-057 A4 does not state for an engine 5xx streak.
- **Three stack restarts during one large job:** DT-047 A3 / DT-065 A3 (five kills). For PDF this is blocked by S7 if any kill lands between the spawn and the commit of the `runs` row. Each kill of an `improve` call also adds a reservation counted against the cap (DT-018 A3 counts reserved plus settled), and nothing bounds that across five kills other than the cap itself.
- **Live handler outlasting the expiry:** DT-057 A3, DT-065 A2. The mechanism waits on DT-002 A7. Closed in acceptance.
- **Paused worker resuming:** variant 1 rests on void evidence (S2). Variant 2 is covered for completion only (S1). The parts mutations are not pinnable as written (S3).

## The architect's listed movements, checked

| Movement listed | Verdict |
| --- | --- |
| Stage policy mandatory, five handlers silent | Real, and worse: three handlers have no item kind at all, and `pdf-run` needs two policies (S4) |
| Child unrecorded between spawn and commit | Real; the stated mitigation (deadline) blocks the only slot (S7) |
| Reaping with two workers leans on unprobed liveness | Real; plus DT-054 A5 has no liveness condition at all (S7) |
| Two PDF passes against latency and memory | Latency open, memory not affected (S19) |
| Three start-up deadline checks without an owner | Real; the shipped defaults already violate one (S5) |
| New error codes not required in the prototype message table | Real (S16) |
| Real scanner in CI vs network block | Closed: signatures are baked (DT-052 A5), DT-008 A2 pre-pulls every image |
| Cyrillic filename has no mechanism | A mechanism exists; the test needs the second header form (S18) |
| Must-ship ticket depends on a second-list ticket | Understated: 3 must-ship tickets depend on 17 second-list tickets (S9) |

Not listed: S1, S2, S3 (the part analysis), S6, S8, S10, S11, S12, S13, S17, S20.

## Splits

Halves checked: 002/009/016, 005/019/037, 021/057, 022/068, 004/069, 047/073, 059/030, 050/067, 056/062, 024/058, 045/040.

**Nothing fell between the halves** for:
- the stale guard (DT-057 A2)
- schema privileges (DT-021 A6)
- finalize (DT-021 A4)
- the kill tests (DT-047 A1–A6, DT-073 A1–A3)
- the reaping (DT-059 A3)
- the audit reader (DT-067 A5)
- the attack plan export (DT-056 A3)

**One line went missing.** The round-1 requirement that an upload rejected with a malicious verdict is completed by recovery "exactly once" now lives only in DT-067 A2/A3, which is in the second list. So the split put the half that carries decision 9's escape-proofing behind the cut (S9).

**`owns`:** the script found no parallel overlap. Every overlap is nested and sequential (for example DT-040 and DT-055 both own `apps/api/src/uploads/**`, and DT-055 depends on DT-040). The one hidden collision is `packages/queue/**` for new item kinds (S4).

## Graph, waves, critical path

- 80 files: 79 with status `proposed` (4 of them deferred by title, per README convention) and 1 dropped. No missing dependency and no cycle.
- Waves reproduce INDEX exactly; deferred tickets appear in waves 4 and 7 and are not scheduled.
- Critical path: 14 tickets, DT-001, 020, 018, 021, 045, 024, 038, 039, 065, 061, 071, 070, 098, 099. This matches the claim.
- DT-047 (kill the worker) is in wave 7, which matches.

## Status of R1–R34

| # | Status | Line that now carries it / where it moved |
| --- | --- | --- |
| R1 | Closed (Markdown); moved (PDF) | DT-024 A3, DT-018 A5, DT-047 A2; PDF subject undefined, S12 |
| R2 | Closed; moved | DT-018 A1/A5/A6, DT-022 A2; voids the probe's variant-1 evidence, S2 |
| R3 | Moved | DT-057 A2 covers completion only, S1; parts not pinnable, S3 |
| R4 | Closed for units/finalize; moved | DT-021 A3/A4, DT-057 A3/A4; closed kind list, S4; defaults, S5 |
| R5 | Closed | DT-068 A1/A2, DT-080 A2 |
| R6 | Closed | DT-080 A7, DT-081 A7 (fake returns different text) |
| R7 | Closed | DT-039 A5, depends on DT-080; glossary on PDF DT-026 A3 (second list) |
| R8 | Closed; moved | DT-013 A4, DT-030 A5, DT-059 A1–A3; slot blocked, S7 |
| R9 | Moved | DT-029 A6 lease; lease > expiry, S5; ledger order, S6 |
| R10 | Closed; moved | DT-050 A4, DT-067 A2; recovery liveness, S8; behind cut, S9 |
| R11 | Closed; moved | DT-052 A6, DT-053 A5, DT-056 A3; inspector precedence, S13 |
| R12 | Closed | DT-070 A5, DT-071 A3 |
| R13 | Closed | DT-007 A5/A6 fragments |
| R14 | Closed; moved | DT-009 A4, DT-005 A6, DT-037 A2–A4; DT-009 behind the cut, S9 |
| R15 | Closed | DT-040 A2 (spy on `submitTranslation`), A6; DT-017 A1; DT-042 A2 |
| R16 | Closed; moved | DT-038 A7, DT-039 A1, DT-071 A3; ledger subject, S12 |
| R17 | Closed | DT-055 A1 (`socket.bytesRead`) |
| R18 | Closed | All listed edges present; critical path recomputed equal |
| R19 | Closed; moved | No parallel `owns` overlap; queue kinds, S4 |
| R20 | Closed | DT-021 A6, DT-002 A4 |
| R21 | Closed | DT-045 A5 creates `uploads` |
| R22 | Closed | DT-017 A6 |
| R23 | Closed | DT-074 A1–A3 |
| R24 | Closed | DT-066 A1/A2/A6, DT-049 A8, DT-042 A6 |
| R25 | Closed; moved | DT-075 A1; A2 has no product owner, S11 |
| R26 | Closed | DT-004 A1, DT-069 A2, DT-041 A1 (`built_by`, `api-only`) |
| R27 | Partly | Requirements table remapped; trace rows misstated, S15 |
| R28 | Moved | Schedule reproduces; cut line not closed and not honest, S9 |
| R29 | Closed | DT-001 A7, DT-006 A4 (arm64 manifest) |
| R30 | Closed | DT-001 Context: the upgraded starter comes first, no fallback |
| R31 | Closed | DT-001 A3, DT-030 A6: a plain clone starts |
| R32 | Closed | DT-010 A1 anchored grep; DT-001 A8 and DT-099 A5 exclude backlog; the "before submission" grep is kept passable by DT-071 A8 but should go, S14 |
| R33 | Mostly closed | "Opus" and "Owner decision" removed; DT-099 line 25, A7 and the account name remain, S14 |
| R34 | Mostly closed | DT-061 A2 fixes the bound before the first run; DT-020 A8 migration order; DT-068 A5 real-provider run; DT-025/033 deferred with reasons |

## Checked and sound

- DT-018 ledger identity, the cap under the job-row lock, and the unknown price.
- DT-020 schema, roles and the `after` ordering.
- DT-021 transactional enqueue and completion, and the finalize count under the lock.
- DT-057 A1/A4/A5/A7 counting of deliveries versus failures.
- DT-022 retry layer and network guard.
- DT-068 A2 (no default client).
- DT-080 tool list and the Runner.
- DT-045 boundary and extension points.
- DT-040 idempotency through `@nestjs/idempotency` with a spy.
- DT-043/DT-049 single guard and block on both doors.
- DT-055 byte metric.
- DT-017 atomic put and the fresh-volume ownership.
- DT-028 digest pinning and baked models.
- DT-074 stand-in.
- DT-036 hostile Markdown.
- DT-031 timings.
- DT-058 multiset check with separator normalisation.
- DT-007 generator baseline and determinism.
- DT-008 network block with pre-pull.
- DT-046 brand without logo or typeface files.
- DT-066 recipe with step 0 and the protocol-version tie.
- DT-072 three criteria with an independent checker.
- DT-064 report from the ledger reader.
- DT-060 chrF with the judge labelled uncalibrated.
- DT-061 open model and the fixed bound.
- No parallel `owns` overlap; the critical path and the waves reproduce.

## Not read or not verified

- The pg-boss source of the attempt-aware complete (not installed locally; the search was stopped). The predicate equivalence in S3 is therefore inferred, not observed.
- The ADR records and probe folders the tickets name, other than a-stale-worker (they do not exist yet).
- The starter repository and the round-1 ticket files, which were not kept; the split check rests on the round-1 report.
- JOURNAL decisions were not re-read in full this round; I relied on the round-1 summary of decisions 1–39.
