# Probe: web-framework

Builds the same two pages in three options and measures them. Feeds record 0006.

Rerun: `tools/probes/web-framework/run.sh` (needs Node and network access to the npm registry; installs into this folder; refuses to start when the load average is above 20). The committed output of the last run is `output/run-output.txt`.

## The pages

- A sign-in page with a form that posts to `/auth/sign-in`, which sets the cookie `session` and redirects to the protected page.
- A protected page `/jobs/demo` that shows progress from an event stream (`GET /events`, four events, needs the cookie).

## The options

- `next`: Next.js with the app router. The refusal is a `proxy.js` file that runs before the page is rendered.
- `spa`: a React single-page app built with Vite and served by an API process (Fastify). The API checks the cookie on `/jobs/*` before it sends the page file.
- `templates`: server-rendered templates (Eta) in a Fastify process, with a few lines of script for the stream.

A fourth row per option, `client-gate`, builds the same protected page with the check done in the browser: the page and its script are delivered, and the script asks `/auth/me` and moves a signed-out visitor away. It exists for `next` and `spa` only, because a template page is rendered on the server by construction.

## What the run prints

Per option: the answer to a request for the protected page without a session cookie (status, location, number of script tags in the body) and whether that counts as refused before any script runs (a redirect or a 401 or 403 with no script tag in the body); the client JavaScript of the protected page (external script files fetched plus inline scripts, raw and gzipped bytes); the event stream with and without the cookie; the build time with the load average before and after.

## Limits of what was measured

- The pages are minimal. The bundle sizes show the weight of the framework runtime, not the weight of the real interface.
- Server memory, cold start of the server, hot reload and developer experience were not measured.
- The Next.js process is `next start` (the default server), not the standalone output the product image uses.
- Build times come from a shared machine under load and are quoted with the load average.
