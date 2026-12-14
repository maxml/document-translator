---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: low
---

# 0006 Web framework: Next.js, against a single-page app served by the API and against server-rendered templates

## Context and problem statement

The web interface has two kinds of page. A sign-in page is public. The page of a job is protected: it shows the progress of a translation and is meant for a signed-in person only. The question is which web framework builds them, and in particular whether a visitor without a session is turned away before any script of the protected page reaches the browser.

What the code does today, read at the commit of this record and not run here:

- `apps/web` is a Next.js application (16.5.1, registry read 2026-12-14) with the app router, `output: 'standalone'` and the locale routing of next-intl. Of its 97 tracked files, 10 import `next/navigation`, `next/link` or `next-intl`, and 17 are client components.
- `apps/web/proxy.ts` only hands every request to the next-intl locale routing. It does not look at the session.
- The protected page `app/[locale]/jobs/[id]/page.tsx` renders `JobPage`, which wraps its content in `RequireSession`. That component is a client component: it asks `GET /auth/me` of the API from the browser and, on a 401, moves the person to sign in. So a signed-out visitor receives the page and its script first and is turned away after the script has run. This is the pattern measured as Q2 below.
- The session is the API's httpOnly cookie `dt_user_session`. It is set by the API, which is a separate origin. A cookie is scoped to a host and not to a port, so the web server sees it only when the interface and the API share a host name; this is a reading of the cookie rules and of `session-cookies.ts`, not a run.
- The job page does not read an event stream. It asks `GET /jobs/:id` every 1.5 seconds until the state is final (DECISIONS.md, "The web interface follows a job by its id and holds no session of its own"). The probe pages below show progress from an event stream because the ticket of this record named that workload; the product does not use a stream.

The workspace this project began from ships Next.js. This is a fact and not a reason for the choice.

Versions: Next.js 16.5.1 (registry read 2026-12-14), React 19.3.1 (registry read 2026-12-14), Vite 8.4.3 (registry read 2026-12-14), Fastify 5.12.9 (registry read 2026-12-14), Eta 4.6.1 (registry read 2026-12-14).

## Decision drivers

- A signed-out visitor is refused before any script of the protected page runs.
- A small client bundle for a page whose job is a progress bar.
- A short build.
- The interface already exists and is tested, so the cost of changing the framework counts.
- One language and one toolchain for the interface and for the packages it shares (`packages/ui`, `packages/shared-types`).

## Considered options

- Next.js 16.5.1 with the app router and a `proxy.js` file (registry read 2026-12-14)
- A single-page app built with Vite 8.4.3 and React 19.3.1 and served by the API process (registry read 2026-12-14)
- Server-rendered templates (Eta 4.6.1) in a Fastify 5.12.9 process, with a few lines of script for the stream (registry read 2026-12-14)

## Decision outcome

Chosen option: Next.js, because the interface is already written against it, and the measured rows do not give a reason to pay the cost of a port. The run does not favour it: on every row that has a number, either of the other two options is better, and on the one row that is a yes or no all three give the same answer. So the choice rests on the cost of switching and on nothing the run measured in its favour.

- What the run shows for Next.js: with a `proxy.js` file it refuses a signed-out visitor with a redirect and no script tag in the body (Q1), and the event stream works behind its route handlers (Q5).
- What the run shows against it: the client JavaScript of the protected page is 576559 bytes against 219981 for the single-page app and 222 for templates (Q3), and the build takes 30.0 seconds against 4.2 and none (Q4).
- The cost of switching: 97 tracked files in `apps/web`, of which 10 import the framework and 17 are client components; the locale routing would be replaced by hand; the container image is built from the standalone output. This is the reason to stay, and it is a reading of the code and not a measurement.
- What would make us revisit: a measured first-load cost on the real pages that the product's users feel, or a need for the server to refuse signed-out visitors that the proxy cannot meet because of the cookie's host.

### Consequences

- Good, the existing interface, its tests and its locale routing stay as they are.
- Good, the framework can refuse a signed-out visitor before the page is rendered (Q1).
- Bad, the client bundle of a minimal protected page is 576559 bytes, 2.6 times the single-page app (Q3).
- Bad, the build is 30.0 seconds against 4.2 (Q4).
- Bad, the shipped interface does not use the refusal that Next.js offers: its session check runs in the browser after the script was delivered (Q2). Moving it into `proxy.ts` is open work, and it depends on the cookie being visible to the web server.

### Measured rows for the choice

- Q1 Next.js: `status 307, location /sign-in, script tags in body 0`, refused before any script runs.
- Q5 Next.js: `4 events with a session cookie, status 401 without one`.

### Measured rows against the choice

- Q2 Next.js: the check in the browser only gives `status 200, script tags in body 10`, so the page and its script are delivered before the check.
- Q3 Next.js: `7 files and 3 inline scripts, 576559 bytes, 178305 bytes gzipped`, against `219981 bytes` for the single-page app and `222 bytes` for templates.
- Q4 Next.js: `build time: 30.0 seconds`, against `4.2 seconds` and `0.0 seconds`.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-041; the size and first-load time of the real pages, which carry the interface package, the locale messages and a query library
- D2: exposed (yes); ticket: DT-043; the cookie is set by the API's origin, so whether a web-server refusal can see it depends on the deployment's host names
- D3: exposed (no); ticket: DT-061; memory and cold start of the server process of each option, which the stack does not size on
- D4: exposed (yes); ticket: DT-076; the interface package and its Storybook service are built for React, which the single-page option shares and the template option does not
- D5: exposed (no); ticket: DT-041; hot reload and developer experience

## Pros and cons of the options

### Next.js

- Good, the interface exists in it, with its tests and locale routing (cost of switching, not measured).
- Good, it refuses a signed-out visitor in a `proxy.js` file before any script (Q1).
- Bad, the largest client bundle and the longest build of the three (Q3, Q4).

### A single-page app served by the API

- Good, 219981 bytes of client JavaScript and a build of 4.2 seconds (Q3, Q4); the API process can check the cookie on the protected path before it sends the page file (Q1).
- Bad, the check in the browser alone does not refuse before the script (Q2), so the API route has to do it.
- Rejected because: it is smaller and faster to build, and it was not chosen only for the cost of porting 10 framework-bound files and the locale routing of an interface that already exists; that is a judgement about cost, not a measured row, and the switch stays open if the revisit conditions above occur.

### Server-rendered templates

- Good, 222 bytes of client JavaScript and no build step (Q3, Q4); the page is refused before any script because it is rendered on the server (Q1).
- Bad, the interface package and its Storybook service are React components (D4), so templates would be a second interface in a second language of markup.
- Rejected because: the interface package, the Storybook service and the existing pages are React, and a second rendering path would have to reproduce their components; the measured rows favour it, so this is again the cost of switching and not a measurement.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Is the protected page refused before any script runs when no session cookie is sent | Next.js | `status 307`, `script tags in body 0`, refused: yes | run-output.txt:next: protected page without a session cookie |
| Q1 Is the protected page refused before any script runs when no session cookie is sent | Single-page app | `status 307`, `script tags in body 0`, refused: yes | run-output.txt:spa: protected page without a session cookie |
| Q1 Is the protected page refused before any script runs when no session cookie is sent | Templates | `status 307`, `script tags in body 0`, refused: yes | run-output.txt:templates: protected page without a session cookie |
| Q2 Is the page refused before any script runs when the check is made in the browser only | Next.js | `status 200`, `script tags in body 10`, refused: no | run-output.txt:next: same page with the check in the browser only |
| Q2 Is the page refused before any script runs when the check is made in the browser only | Single-page app | `status 200`, `script tags in body 1`, refused: no | run-output.txt:spa: same page with the check in the browser only |
| Q3 How much JavaScript does the protected page load | Next.js | 7 files and 3 inline scripts, 576559 bytes, 178305 bytes gzipped | run-output.txt:next: client JavaScript |
| Q3 How much JavaScript does the protected page load | Single-page app | 1 file and 0 inline scripts, 219981 bytes, 68108 bytes gzipped | run-output.txt:spa: client JavaScript |
| Q3 How much JavaScript does the protected page load | Templates | 0 files and 1 inline script, 222 bytes, 169 bytes gzipped | run-output.txt:templates: client JavaScript |
| Q4 How long is the build | Next.js | 30.0 seconds, load average 33.02 before and 31.17 after | run-output.txt:next: build time |
| Q4 How long is the build | Single-page app | 4.2 seconds, load average 31.17 before and 31.17 after | run-output.txt:spa: build time |
| Q4 How long is the build | Templates | 0.0 seconds, there is no build step | run-output.txt:templates: build time |
| Q5 Does the page show progress from an event stream, and is the stream closed to a visitor without a cookie | Next.js | 4 events with a session cookie, status 401 without one | run-output.txt:next: event stream |
| Q5 Does the page show progress from an event stream, and is the stream closed to a visitor without a cookie | Single-page app | 4 events with a session cookie, status 401 without one | run-output.txt:spa: event stream |
| Q5 Does the page show progress from an event stream, and is the stream closed to a visitor without a cookie | Templates | 4 events with a session cookie, status 401 without one | run-output.txt:templates: event stream |

## Not tested

- The real pages of the product: the probe pages are minimal, so the sizes show the weight of each framework's runtime and not of the interface.
- That the stream reaches a browser: the run reads the stream with a plain HTTP client, and no browser was driven.
- The shipped `apps/web` was read, not run, for this record; Q2 measures the pattern it uses, on a probe page.
- Memory and cold start of each server, hot reload, and the time to first paint.
- The Next.js standalone output that the product image uses: the run starts `next start`.
- A reverse proxy between the browser and the web server, and the cookie across two host names.
- Build times on a quiet machine: the quoted times were taken at a load average of about 31.

## Known differences not measured

- D1: the size and first-load time of the real pages, which carry the interface package, the locale messages and a query library.
- D2: the cookie is set by the API's origin; whether a web-server refusal can see it depends on the host names of the deployment.
- D3: memory and cold start of the server process of each option.
- D4: the interface package and its Storybook service are React, which the single-page option shares and the template option does not.
- D5: hot reload and developer experience.

## Reproduce

Run `tools/probes/web-framework/run.sh`. The committed output of the quoted run is under `tools/probes/web-framework/output/`. Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it, as `file:locator` references. The file is `run-output.txt` and the locator is a text that selects the line.

The run needs Node and the npm registry; it installs into the probe folder. Package versions were taken from the registry: registry read 2026-12-14. Build times come from a shared loaded host and are quoted with the load average.

## Links

- DECISIONS.md, "The web interface follows a job by its id and holds no session of its own"
- Record 0012, the monorepo tool
