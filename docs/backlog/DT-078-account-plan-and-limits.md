---
id: DT-078
title: Give every account a plan and read its limits from the plan
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-043, DT-095]
owns: [packages/plans/**, packages/db/prisma/schema/plans.prisma, packages/db/prisma/migrations/*_plans/**, apps/api/src/account-settings/**, apps/worker/src/plans/**, packages/shared-types/src/errors/plans.ts, packages/shared-types/src/errors/plans.messages.json, docs/decisions/DT-078.md, docs/prompts/DT-078.md]
must_not_touch: [packages/auth/**, apps/web/**]
---
## Goal

The limits a user meets (how large a file may be, how many pages, how many translations at once) are values of the plan their account is on, read in one place, so that a later paid plan changes numbers in a table and no code.

## Context

This project requires that limits are not put in front of the user on the upload form: they are settings of the account, shown on the Settings screen of the profile (DT-079), and a user meets a limit when they hit it, in the specific error that names it. The same Settings screen is where an upgrade will be offered, so the limits have to belong to something an account can change: a plan.

A plan is a row with a name and four limits: the largest PDF in bytes, the largest text or subtitle file in bytes, the largest page count of a PDF, and the number of translations an account may have in flight at once. This version ships one plan, `free`, seeded by this ticket's migration with these values: 25 MiB, 170 kB (170,000 bytes, the text file ceiling of DT-095, which is sized so that the largest text job ends within 2 hours), 400 pages and 2. The time per unit behind that size is an assumption; DT-061 A4 measures it and raises the ceiling, and the free plan's text limit stays at the seeded value until a later change raises it under the new ceiling. Every account is on a plan; an account created without one gets `free`.

"Translations at once" counts jobs. A job is in flight from the moment intake accepts it until it reaches `succeeded`, `failed` or `cancelled`. The limit is what the product will sell: the free plan keeps the load of an account low, and a paid plan that lifts it is DT-086, written down and not scheduled. It is enforced from this version, at intake, on both doors: `admitJob` of this package runs inside the transaction in which `submitTranslation` creates the job (DT-045 A6), locks the account's row, counts the account's jobs in flight, and refuses with `translations_at_once_limit` when the new job would pass the limit. The error names the limit and its value, and its message says that a translation in flight has to finish first.

Uploads at once is a different thing and no plan value. The HTTP edge holds a small number of upload slots per account and in total to protect the server from one client opening many slow uploads (DT-055 A4). Those two numbers are configuration of the edge, the Settings screen does not show them, and nothing calls them "translations at once".

Limits are enforced at intake and at no other time. `limitsFor(accountId)` in `packages/plans` returns the limits of an account's plan. Four enforcers call it, all part of intake and all named in the architecture check: the HTTP edge for the declared length (DT-055 A1) and the release gate for the two size limits (DT-045 A5), which run while the file arrives and before a job exists; `admitJob`; and `submitTranslation`, which stores the limits it read in the row `job_limits` of the new job through `storeLimits` of this package, in the same transaction. Every check that runs once the job exists (the page count check of DT-054 A2 and A8, proved on the stack by DT-065 A6) reads `limitsOfJob(jobId)`, the limits the job was accepted under. Two callers enforce nothing and carry no marker: the settings route, which shows what `limitsFor` returns, and the two start-up hooks, which read every plan through `allPlans()` of this package. The check judges the marked files only and puts no rule on who else imports a reader. A change of a plan, or of the plan an account is on, therefore applies to the next job and never to one already accepted: a job is not failed, shortened or re-checked because a limit changed after intake.

The server keeps ceilings of its own, which are configuration and not per account: the largest body the HTTP server will read for anyone and the upload slots of the edge (DT-055), and the page ceiling and the text file ceiling the deadlines module is validated for (DT-095 A2). No plan may hold a limit above a ceiling, and the API and the worker refuse to start when one does. The refusal lives in two start-up hooks of this ticket, `apps/api/src/account-settings/startup.ts` and `apps/worker/src/plans/startup.ts`, which the applications discover by the convention of DT-007.

This ticket lands before the doors and before most enforcers, so its tests stop at what exists in its own wave. It tests its own functions against the database: `limitsFor`, `limitsOfJob`, `storeLimits`, `admitJob` and `limitRefusal`, the one constructor of a refusal that names a limit. The same behaviour at `submitTranslation` is tested in DT-045 A5 and A6, and at each door in the ticket where the door exists (DT-040 A1, DT-042 A1, DT-032 A4). An enforcer declares itself: its file exports the marker `planLimitEnforcer` with the limit it enforces and the reader it calls, and the architecture check finds the markers. The check holds, in this package, the list of the enforcers this version expects, each with the ticket that writes it: the HTTP edge length check (DT-055 A1), the release gate and `submitTranslation` (DT-045 A5, A6), the page check of the file checks (DT-054 A8, whose refusal on both sides of the limit DT-065 A6 proves on the stack), and `admitJob` (this ticket). Each of those lines names the marker and `limitRefusal`, so whoever writes an enforcer finds the rule in its own ticket. An expected enforcer with no marker in the tree is pending while `docs/decisions/DT-NNN.md` of its ticket does not exist, and fails the check from the commit that adds that file. No later ticket edits the list.

`GET /account/settings`, in the API module `apps/api/src/account-settings/`, returns the account's e-mail, its plan's name and the four limits. It is the route the Settings screen reads. No route changes a plan in this version; buying one is DT-085 and DT-086, written down and not scheduled.

## Acceptance

A1. When the migrations run on an empty database, the system shall create the plan `free` with the four shipped limits, and every account shall be on exactly one plan, an account created without one being put on `free` in the transaction that creates it. → test: packages/plans/src/plan.int.spec.ts::the free plan exists with its four limits and a new account is on it

A2. The system shall expose `limitsFor(accountId)` as the reader of an account's plan limits and `limitsOfJob(jobId)` as the reader of the limits a job was accepted under, and the architecture check shall find every file that exports the marker `planLimitEnforcer` and require that it calls the reader its marker names (`limitsFor` for the HTTP edge length check, the release gate, `admitJob` and `submitTranslation`; `limitsOfJob` for a page check); a config slice that exists shall export no size, page or count of translations other than the named ceilings; and an expected enforcer with no marker in the tree shall be reported as pending while the decision fragment of its ticket is absent and shall fail the check by name once that fragment exists. → test: packages/plans/src/surface.spec.ts::on the tree admitJob is found and every other expected enforcer is found or pending by its ticket; in fixture trees a marked release gate that compares with a constant fails by name, an unmarked route that calls `limitsFor` passes, a slice that exports a size cap fails, and an expected enforcer that is missing beside its ticket's decision fragment fails as missing

A3. When the limits of an account's plan are changed in the database, or the account is put on another plan, the system shall return the new values from the next call of `limitsFor` for that account with no restart, shall leave an account on another plan unchanged, and shall leave every job already accepted under the limits `storeLimits` wrote for it: `limitsOfJob` of a job accepted under a page limit of 400 shall still return 400 after the plan's limit was lowered to 100. → test: packages/plans/src/enforce.int.spec.ts::an account moved to a second plan with a smaller size limit reads the smaller limit at once while an account on the free plan reads the old one, and a job whose limits were stored before its plan was lowered reads the limits it was accepted under

A4. If a plan holds a limit above the server ceiling for that limit, then the system shall refuse to start the API and the worker, through the start-up hooks `apps/api/src/account-settings/startup.ts` and `apps/worker/src/plans/startup.ts`, which read every plan through `allPlans()` of this package, and name the plan, the limit and the ceiling. → test: packages/plans/src/ceilings.int.spec.ts::each of the two hooks throws with the plan, the limit and the ceiling named for a plan with a page limit above the page ceiling and for one with a text size above the text file ceiling, and both pass on the shipped plan

A5. When `GET /account/settings` is called, the system shall return the caller's e-mail, the name of its plan and the four limits as `limitsFor` returns them, and no other account's data; if the caller is not signed in, then the system shall answer 401. → test: apps/api/src/account-settings/settings.int.spec.ts::the route returns the caller's plan and limits after an API restart and nothing for an anonymous caller

A6. If an upload or a job is refused because of a plan limit, then the system shall build the error through `limitRefusal` of this package, which names in the error's detail the limit that was hit and its value for that account's plan, for each of the four limits, and the architecture check of A2 shall fail a marked enforcer that raises a limit error any other way. → test: packages/plans/src/messages.int.spec.ts::each of the four refusals built for an account on a second plan carries the limit's name and the value of that plan, and a fixture enforcer that throws its own error fails the surface check

A7. If an account already has as many jobs in flight as its plan allows, then the system shall refuse, in `admitJob` called inside the transaction that would insert the job row, with `translations_at_once_limit`, and shall admit the next job as soon as one in flight reaches a terminal state; when five transactions of one account each call `admitJob` and insert a job row against a limit of 2 with none in flight, the system shall commit exactly two. → test: packages/plans/src/admit.int.spec.ts::with two job rows in flight a third admission is refused with the limit named, five racing transactions commit two job rows, an account on a seeded plan with a limit of 10 commits ten, and an admission passes again after one job finishes, fails or is cancelled

## Test plan

Integration tests run on Jest against a real PostgreSQL. No test of this ticket calls a door, the intake package or an enforcer of another ticket, and none is skipped: A3, A6 and A7 call this package's functions, with job rows the test inserts itself through the schema of DT-020.

A test elsewhere that needs more than two jobs in flight for one account (the load test, the large-document run) seeds its own plan row with a higher limit and puts its accounts on it; `packages/plans/testing` exports the helper `seedPlan(name, limits)` for that, and A7 uses it for its case of 10.

The plan rows are a durable record with three readers, each tested: `limitsFor` (A3), the start-up hooks through `allPlans()` (A4) and the settings route (A5).

A2 is the test that keeps the rule in one place. It does not guess what a size is from the shape of an expression. It finds the markers, asserts for each marked file the call to the reader its marker names, and reads the exports of the intake, edge and sandbox config slices that exist. A new enforcer exports the marker in its own file; the list of expected enforcers is written once here.

The limits stored for a job are a durable record with a reader: `limitsOfJob`, which the page check calls, tested in A3 after the plan row was changed.

Mutation for A2: let the check treat a missing expected enforcer as pending whether or not its ticket's fragment exists; the fixture tree with the fragment and no marker passes and the test goes red. Second mutation: remove the call of `limitsFor` from `admitJob` and count against a constant; the surface test goes red and names `admitJob`.

Mutation for A3: cache the limits per process at start; the changed plan is not applied and the test goes red. Second mutation: let `limitsOfJob` read the plan row of the job's account; the stored-limits case goes red with 100.

Mutation for A7: count the jobs in flight without the lock on the account's row; the racing case goes red with more than two jobs. Second mutation: count only `running` jobs; the third job is accepted while two are queued and the test goes red.

Mutation for A4: skip the ceiling comparison; the start succeeds and the test goes red.

Mutation for A6: fill the message from the `free` plan for every account; the second plan's refusal goes red on the value.

## Must not

Hold a limit as a constant in a check. Read a plan row after intake for a job that exists. Fail or change a job already accepted because a limit changed. Show limit values on the upload form or the new translation screen. Let any route change an account's plan in this version. Let a plan pass a server ceiling.

## Out of scope

The Settings screen and the upgrade button (DT-079). The page where a user buys more (DT-085) and the monthly subscription (DT-086), both written down and not scheduled. Changing limits from the administrator application (DT-091, not scheduled). The enforcement points themselves, which stay in their tickets and read the limit from here.

## Open questions

- Whether a job that waits for its upload to be inspected counts as in flight. Default: yes, from the moment the job row exists, so an account cannot hold many uploads in inspection at once.
- Whether an administrator can put an account on another plan before payment exists. Default: no route in this version; a row changed in the database is the only way, and A3 proves the readers follow it.
