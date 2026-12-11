---
id: DT-077
title: Run the administrator application as its own service with an overview of service health and accounts
status: proposed
priority: P1
size: M
risk: high
epic: EP-07
depends_on: [DT-043, DT-063, DT-076]
owns: [apps/admin/**, apps/api/src/admin-overview/**, compose/admin.yml, packages/ui/src/screens/admin/**, packages/shared-types/src/errors/admin.ts, packages/shared-types/src/errors/admin.messages.json, docs/decisions/DT-077.md, docs/prompts/DT-077.md]
must_not_touch: [apps/web/**, apps/api/src/admin/**, apps/api/src/ops/**]
---
## Goal

An administrator signs in to an application of their own, separate from the translator, and sees on one screen whether each service is healthy and how many accounts there are, and a person without the administrator role gets nothing from it.

## Context

This project requires that roles are real and that the administrator application is brought up as a separate service. Everything it needs exists: accounts carry a role (DT-043), each service reports its health (DT-063), and the screens come from the interface package (DT-076). The administrator application is shown in this version as one working screen with a menu around it; the sections behind the menu are tickets of their own and are not built now.

The application is `apps/admin`, a Next.js application with its own compose fragment, its own port, its own sign-in page and its own session. It signs in against the same accounts through `POST /admin/session` (DT-043 A8), which asks `requireAdministrator` before it creates a session of the audience `admin` under a cookie name of its own. A person with the role `user` who gives the right password is refused with `admin_role_required` and gets no session. A session of the user application is not accepted here even when its account is an administrator: the administrator signs in again on this application, and signing in or out here leaves the session of the user application as it was. Cookie scope and origins: both cookies are host-only, HttpOnly and SameSite=Lax with the path `/`; the two applications are two origins on one host, the API allows credentialed requests from exactly those two configured origins, and it refuses a request whose origin does not belong to the audience of the session it carries (DT-043 A8). The translator shows no link to this application.

This ticket takes `apps/admin` and `compose/admin.yml` over from DT-001, which created both as shells. The shell's root layout, stylesheet and styling configuration are replaced here: the root layout returns `RootDocument` of the interface package, and the only styling configuration left is the one-line PostCSS file that re-exports the package's (DT-076 A2). Until this ticket lands the element check of DT-076 A2 reports the tree as pending; from the commit that adds `docs/decisions/DT-077.md` it judges the tree in CI, so A6 must pass before that file is added.

The one screen is the overview. It has two parts.

- Service health, one row per service of the compose stack and one row for the model provider. Each row shows a state (`up`, `degraded`, `down`, `completed` for a service that runs once, or `unknown` before its first check after an API restart), when it was last checked, and for a service that is `degraded` or `down` the name of the failed check. The rows are what `serviceHealth()` of DT-063 A8 returns, which this ticket reads and does not reimplement; a service that is cut is absent from the compose configuration and therefore has no row. This ticket declares the health check and the probe label of its own service in `compose/admin.yml`, and `compose-check` of DT-001 A6 holds their form (A1).
- Accounts summary: the number of accounts, how many are administrators and how many are blocked.

The menu lists the further sections: Accounts, Jobs, Usage and cost, System glossary and Settings. In this version an entry is visible, marked as not available yet, and does not navigate. Each is a ticket that is written down and not scheduled (DT-087 to DT-091), and each of those waits for the market investigation (DT-083), because what the administrator application should count follows from what the product is measured by.

What stays an API route in this version, with the README giving the commands: listing blocked accounts and rejected uploads and lifting a block (DT-053 A6, A7), and the on-call view (DT-063 A4). The overview reads none of them.

The data of the overview comes from one route, `GET /admin/overview`, in the API module `apps/api/src/admin-overview/`, registered through the generated barrel and answered for an administrator only.

## Acceptance

A1. When `docker compose up --build --wait` has finished, the system shall serve the administrator application from its own service, healthy, on its own published port, and the web application shall contain no route, link or bundle of it. → command: `apps/admin/e2e/service.sh` exits 0 after `docker compose ps --format json` shows the service healthy and a crawl of the web application finds no link to it, and `node tools/submodules/compose-check.mjs` exits 0 with `compose/admin.yml` declaring its `healthcheck` and a `health.probe` label with the application's health address (the grammar of DT-001 A6)

A2. When an account with the role `admin` signs in on the administrator application, the system shall open the overview with a session of the audience `admin` under the administrator cookie name; if an account with the role `user` signs in there with its correct password, then the system shall refuse with `admin_role_required`, create no session and show nothing of the overview; if a signed-in administrator's role is changed to `user`, then the system shall refuse the next request; and signing in or out on the administrator application shall leave a session of the user application in the same browser valid, and the reverse. → test: apps/admin/e2e/sign-in.spec.ts::an administrator reaches the overview, a user with the right password is refused and sees nothing, a demoted administrator is refused on the next request, and with both applications signed in in one browser signing out of either leaves the other signed in

A3. If `GET /admin/overview` or any other route of the administrator application's API module is called without a session, with the user-application session of an account that is an administrator, with any other user session, with a personal access token of any account, or with an `admin` session from the origin of the user application, then the system shall answer 401, 403 or `admin_role_required` and return no part of the overview. → test: apps/api/src/admin-overview/guard.int.spec.ts::every route of the module refuses an absent session, an administrator's user-application session, a user session, a token and a request from the user application's origin

A4. When the overview is opened, the system shall show one row per service of the compose stack and one for the model provider, each with its state, the time of the last check and the failed check's name when it is `degraded` or `down`, taken from `serviceHealth()` (DT-063 A8); a service that is in the compose configuration and has no row shall fail the test, a one-shot service shall be shown as `completed`, a service that is stopped shall be shown as `down` within the stated interval, and after a restart of the API a row shall be shown as `unknown` until its first check ends. → command: `apps/admin/e2e/health.sh` exits 0 after comparing the rows with `docker compose config --services`, stopping the translation engine by its recorded container id and reading its row as `down`, and restarting the API by its recorded container id and reading `unknown` and then a state on each row

A5. When the overview is opened, the system shall show the number of accounts, the number of administrators and the number of blocked accounts, equal to what a query on the seeded database returns after an API restart. → test: apps/api/src/admin-overview/accounts-summary.int.spec.ts::the three counts equal the seeded rows

A6. The system shall show in the menu the entries Accounts, Jobs, Usage and cost, System glossary and Settings, each marked as not available yet and none navigating, shall take every element of the application from `packages/ui`, and shall have a story for every state of the administrator sign-in and the overview that the inventory lists (signed out, wrong password, role refused, all services up, one degraded, one down). → test: apps/admin/e2e/menu.spec.ts::each menu entry is present, is marked unavailable and leaves the address unchanged when activated; and `node tools/ui/inventory-stories.mjs --ticket DT-077` and `node tools/ui/no-local-elements.mjs apps/admin` exit 0

## Test plan

Integration tests run on Jest against a real PostgreSQL. The browser tests run with Playwright against the compose stack with the engine stand-in.

A4 stops one container, recorded by id when the stack started, and starts it again by that id when the check is done. The health rows are a view of the one list of DT-063 A8, so a service added later appears here without an edit.

A2 covers the case a role check on the page alone would miss: the refusal is made by the sign-in route, before a session exists. The session rules themselves are tested at the guard (DT-043 A8); A2 and A3 show that this application and its routes are behind them.

Mutation for A2: check the role in the page after the session is created; the user case goes red because the overview request is made with a session. Second mutation: give the administrator application the cookie name of the user application; the two-application case goes red on the sign-out.

Mutation for A3: declare the audience `user` on the overview route; the guard test goes red on the administrator's user-application session.

Mutation for A4: build the rows from a list written in this module; the compose comparison goes red on the first service the list lacks.

Mutation for A6: give one menu entry a route; the menu test goes red on the changed address.

## Must not

Serve any administrator page or data from the web application. Decide the role anywhere but `requireAdministrator`. Create or check a session anywhere but the guard and the sign-in route of DT-043. Accept a session of the user application. Accept a personal access token on an administrator route. Show the administrator application's address to a user. Build a section behind a menu entry in this ticket. Mount the Docker socket to read service states.

## Out of scope

Accounts and roles management (DT-087), the jobs view (DT-088), usage and cost (DT-089), editing the system glossary (DT-090) and settings (DT-091), all written down and not scheduled. The block and lift routes (DT-053) and the on-call view (DT-063), which stay API routes. The health checks themselves (DT-063).

## Open questions

- How a deployment reaches the administrator application. Default: its own port on the same host in the compose stack; a second host name or a private network is a deployment choice outside this repository.
- How often the overview asks for the rows. Default: every 30 seconds and on demand; the probes themselves run on the health check interval of the deadlines module (DT-095), and `down` is shown after three failed probes.
