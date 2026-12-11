# System patterns

System patterns lists the rules the code keeps by construction: where things live, how modules are found by path, which files are generated and the rules every worker handler follows. It is written as the design that every part follows.

## Repository layout

The projects live in an Nx workspace with pnpm. The API is NestJS on the Fastify adapter, the worker is NestJS and runs the queue handlers, and the web application and the administrator application are Next.js. The interface package `packages/ui` owns every interface element and runs Storybook as its own service. The shared packages under `packages/` are auth, config, logger, shared-types, telemetry and testing. The translation engine, the PDF engine and a parser sandbox are long-lived services on internal networks with no route out, beside PostgreSQL.

The root `docker-compose.yml` only includes one fragment per service under `compose/`, and every service has a healthcheck and a `health.probe` label. The versions are listed in [the technology list](techStack.md), and the components and their boundaries are described in [the architecture onboarding](architecture/README.md).

## Conventions found by path

Modules are discovered by path convention through generated barrels, so adding one never means editing a shared list. The discovered kinds are API modules and start-up checks, worker handlers and start-up hooks, format adapters, upload inspectors, MCP tools, error catalogue files, intake extension points, post-engine steps, glossary values, web navigation entries, job page panels and screens of the interface package.

Error codes live in one file per domain with a sibling file of user-facing messages. The database schema is one Prisma schema file per domain, and each change is a migration folder named with a timestamp, what it does and the domain. A one-shot compose service applies the migrations in name order.

## Generated files

Shared files are generated from fragments and never edited by hand: the lock file, `.env.example`, the barrels, the ADR index, the decision and prompt logs, the memory technology list, the overview and the contracts file. A change goes into a fragment and the generator rebuilds the shared file. The decisions are indexed in [the ADR index](../docs/adr/README.md) and the meaning of each boundary is held in [the contracts file](../CONTRACTS.md).

## Handler rules

Every worker handler keeps five rules, each held on one object that the handler cannot go around.
- Fenced write: no write of a handler's result commits unless the handler still holds its queue item at the attempt it fetched, and handler code gets a writing transaction only from one function, the fenced write.
- Child processes: a child process belongs to the attempt that requested it, its run row records that attempt and a token, and a run whose attempt is no longer active is ended by its token.
- Registry: the kinds of queue item are a registry, a handler directory exports its kind and the worker barrel registers it.
- Unsettled calls: what happens to a call that was reserved and never settled is decided by the stage that made the call, declared where the call is made; engine stages resend and paid stages apply the outcome-unknown rule.
- Deadlines: every deadline and lease lives in one module, one start-up check validates every relation between them, and the timeout of a fenced transaction is derived from the work inside it.

The queue is pg-boss on the application's own PostgreSQL, joined through its Prisma adapter, and a job is enqueued in the same transaction as the row that describes it. No other queue library is allowed.

Every engine call and model call has exactly one `reserved` and one `settled` event in an append-only ledger, and a unit served from the memo or from another caller's in-flight call writes no ledger rows. The role the application uses can insert into and read the ledger and nothing else.

## Text and language

Text is English. Text in another language is allowed only as sample content under registered sample paths.

## Tests

Jest with `@swc/jest` runs the tests of the API, the worker and the packages, and `vitest` runs those of the web application and the administrator application. Coverage uses the istanbul provider. Interface elements exist only in `packages/ui` and every state has a story. Tests never call a paid API.

## Configuration and secrets

- The only passwords in the tree are local development values in `.env.example`.
- The provider key stays empty in the tree.
- The two applications have separate sessions: a session carries an audience, `user` or `admin`, and a route accepts only the audience it declares.
- No application container mounts the Docker socket.
- Limits are values of the account's plan, enforced at intake only and stored with the accepted job.
