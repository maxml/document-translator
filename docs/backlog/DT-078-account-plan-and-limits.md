---
id: DT-078
title: Give every account a plan and read its limits from the plan
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-043, DT-095]
owns: [packages/plans/**, packages/db/prisma/schema/plans.prisma, packages/db/prisma/migrations/*_plans/**, apps/api/src/account-settings/**, packages/shared-types/src/errors/plans.ts, packages/shared-types/src/errors/plans.messages.json, docs/decisions/DT-078.md, docs/prompts/DT-078.md]
must_not_touch: [packages/auth/**, apps/web/**]
---
## Goal

The limits a user meets (how large a file may be, how many pages, how many translations at once) are values of the plan their account is on, read in one place, so that a later paid plan changes numbers in a table and no code.

## Context

This project requires that limits are not put in front of the user on the upload form: they are settings of the account, shown on the Settings screen of the profile (DT-079), and a user meets a limit when they hit it, in the specific error that names it. The same Settings screen is where an upgrade will be offered, so the limits have to belong to something an account can change: a plan.

A plan is a row with a name and four limits: the largest PDF in bytes, the largest text or subtitle file in bytes, the largest page count of a PDF, and the number of translations an account may have in flight at once. This version ships one plan, `free`, seeded by this ticket's migration with the values the checks used as constants before: 25 MiB, 5 MiB, 400 pages and 2. Every account is on a plan; an account created without one gets `free`.

"Translations at once" counts jobs. A job is in flight from the moment intake accepts it until it reaches `succeeded`, `failed` or `cancelled`. The limit is what the product will sell: the free plan keeps the load of an account low, and a paid plan that lifts it is DT-086, written down and not scheduled. It is enforced from this version, at intake, on both doors: `admitJob` of this package runs inside the transaction in which `submitTranslation` creates the job (DT-045 A6), locks the account's row, counts the account's jobs in flight, and refuses with `translations_at_once_limit` when the new job would pass the limit. The error names the limit and its value, and its message says that a translation in flight has to finish first.

Uploads at once is a different thing and no plan value. The HTTP edge holds a small number of upload slots per account and in total to protect the server from one client opening many slow uploads (DT-055 A4). Those two numbers are configuration of the edge, the Settings screen does not show them, and nothing calls them "translations at once".

Limits are read at intake and at no other time. `limitsFor(accountId)` in `packages/plans` is the only reader of plan rows, and it has four callers, all part of intake and all named in the architecture check: the HTTP edge for the declared length (DT-055 A1) and the release gate for the two size limits (DT-045 A5), which run while the file arrives and before a job exists; `admitJob`; and `submitTranslation`, which stores the limits it read in the row `job_limits` of the new job, in the same transaction. Every check that runs once the job exists (the page count checks, DT-054 A2 and DT-065 A6) reads `limitsOfJob(jobId)`, the limits the job was accepted under. A change of a plan, or of the plan an account is on, therefore applies to the next job and never to one already accepted: a job is not failed, shortened or re-checked because a limit changed after intake.

The server keeps ceilings of its own, which are configuration and not per account: the largest body the HTTP server will read for anyone and the upload slots of the edge (DT-055), and the page ceiling the deadlines module is validated for (DT-095 A2). No plan may hold a limit above a ceiling, and the API and the worker refuse to start when one does.

`GET /account/settings`, in the API module `apps/api/src/account-settings/`, returns the account's e-mail, its plan's name and the four limits. It is the route the Settings screen reads. No route changes a plan in this version; buying one is DT-085 and DT-086, written down and not scheduled.

## Acceptance

A1. When the migrations run on an empty database, the system shall create the plan `free` with the four shipped limits, and every account shall be on exactly one plan, an account created without one being put on `free` in the transaction that creates it. → test: packages/plans/src/plan.int.spec.ts::the free plan exists with its four limits and a new account is on it

A2. The system shall expose `limitsFor(accountId)` as the only reader of plan rows and `limitsOfJob(jobId)` as the only reader of the limits a job was accepted under, and the architecture check shall hold the enforcers by name: the HTTP edge length check, the release gate, `admitJob` and `submitTranslation` shall each call `limitsFor`; the two page checks shall each call `limitsOfJob`; no other file shall import either; and the intake, edge and sandbox config slices shall export no size, page or count of translations other than the named ceilings. An enforcer on the list that is missing from the tree or calls neither function shall fail the check by name. → test: packages/plans/src/surface.spec.ts::each named enforcer is found calling its reader, a fixture release gate that compares with a constant fails by name, a fixture slice that exports a size cap fails, and a renamed enforcer fails as missing

A3. When the limits of an account's plan are changed in the database, or the account is put on another plan, the system shall apply the new values to that account's next job on both doors with no restart, shall leave an account on another plan unchanged, and shall leave every job already accepted under the limits stored for it: a job accepted under a page limit of 400 shall pass its page check after the plan's limit was lowered to 100. → test: packages/plans/src/enforce.int.spec.ts::a second plan with a smaller size limit refuses a file for its account that the free plan accepts for another, through the REST route and through the MCP file path, and a job accepted before its plan was lowered is checked against the limits it was accepted under

A4. If a plan holds a limit above the server ceiling for that limit, then the system shall refuse to start the API and the worker and name the plan, the limit and the ceiling. → test: packages/plans/src/ceilings.int.spec.ts::a plan with a page limit above the page ceiling stops the start with all three named

A5. When `GET /account/settings` is called, the system shall return the caller's e-mail, the name of its plan and the four limits as `limitsFor` returns them, and no other account's data; if the caller is not signed in, then the system shall answer 401. → test: apps/api/src/account-settings/settings.int.spec.ts::the route returns the caller's plan and limits after an API restart and nothing for an anonymous caller

A6. If an upload or a job is refused because of a plan limit, then the system shall name in the error's detail the limit that was hit and its value for that account's plan, for each of the four limits. → test: packages/plans/src/messages.int.spec.ts::each of the four refusals carries the limit's name and the value of the caller's plan

A7. If an account already has as many jobs in flight as its plan allows, then the system shall refuse the next job at intake with `translations_at_once_limit` on the REST route, on the MCP start tool and for a YouTube link alike, create no job row and no queue item, and accept the next job as soon as one in flight reaches a terminal state; when five submissions of one account race against a limit of 2 with none in flight, the system shall accept exactly two. → test: packages/plans/src/admit.int.spec.ts::a third job is refused on both doors with the limit named, five racing submissions give two jobs, and a job is accepted again after one finishes, fails or is cancelled

## Test plan

Integration tests run on Jest against a real PostgreSQL. A3 and A6 run after the enforcing tickets exist; until then they run against the release gate of DT-045 alone and report the other enforcers as skipped by name.

The plan rows are a durable record with two readers, each tested: `limitsFor` (A3) and the settings route (A5).

A2 is the test that keeps the rule in one place. It does not guess what a size is from the shape of an expression. It holds the list of enforcers as file and function names, resolves each in the tree, and asserts the call to its reader; and it reads the exports of the three config slices. A new enforcer is added to the list by the ticket that writes it.

The limits stored for a job are a durable record with a reader: `limitsOfJob`, which the page checks call, tested in A3 after the plan row was changed.

Mutation for A2: restore the constant size cap in the release gate; the surface test goes red and names the release gate.

Mutation for A3: cache the limits per process at start; the changed plan is not applied and the test goes red. Second mutation: let the page check call `limitsFor` in place of `limitsOfJob`; the accepted job goes red, refused under the lowered limit.

Mutation for A7: count the jobs in flight without the lock on the account's row; the racing case goes red with more than two jobs. Second mutation: count only `running` jobs; the third job is accepted while two are queued and the test goes red.

Mutation for A4: skip the ceiling comparison; the start succeeds and the test goes red.

Mutation for A6: fill the message from the `free` plan for every account; the second plan's refusal goes red on the value.

## Must not

Hold a limit as a constant in a check. Read a plan row after intake for a job that exists. Fail or change a job already accepted because a limit changed. Show limit values on the upload form or the new translation screen. Let any route change an account's plan in this version. Let a plan pass a server ceiling.

## Out of scope

The Settings screen and the upgrade button (DT-079). The page where a user buys more (DT-085) and the monthly subscription (DT-086), both written down and not scheduled. Changing limits from the administrator application (DT-091, not scheduled). The enforcement points themselves, which stay in their tickets and read the limit from here.

## Open questions

- Whether a job that waits for its upload to be inspected counts as in flight. Default: yes, from the moment the job row exists, so an account cannot hold many uploads in inspection at once.
- Whether an administrator can put an account on another plan before payment exists. Default: no route in this version; a row changed in the database is the only way, and A3 proves it takes effect.
