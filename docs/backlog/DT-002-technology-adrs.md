---
id: DT-002
title: Record the technology choices as comparison ADRs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: []
owns: [docs/adr/**]
must_not_touch: []
---
## Goal

Every technology in the stack has an ADR that argues it against the alternatives a reviewer would name, so the choice can be defended in the review conversation.

## Context

The backend framework is fixed: NestJS. The frontend, the database and the rest are open and should be chosen for what the assessment weighs most: engineering fundamentals, surviving a restart in the middle of a job, and a clear data model.

An ADR that only describes the chosen option does not count. Each one lists the options considered, the criteria, and the reason each rejected option lost on those criteria. Where a claim rests on a measurement or a primary source, the ADR links it.

## Acceptance

A1. `docs/adr/0000-template.md` is a MADR template with these sections: Status, Date, Confidence, Context and Problem Statement, Decision Drivers, Considered Options, Decision Outcome, Consequences, Pros and Cons of the Options.

A2. One accepted ADR exists for each of these decisions, and each names at least two rejected options with the reason for rejection:
- backend framework: NestJS against plain Fastify or Express and against Python FastAPI
- agents runtime: the JavaScript OpenAI Agents SDK inside the NestJS process against a Python worker using the `openai-agents` package
- database: PostgreSQL against SQLite and MongoDB
- job queue: a PostgreSQL table claimed with `FOR UPDATE SKIP LOCKED` and a lease against BullMQ on Redis, a message broker, and a workflow engine
- data access: the chosen ORM against the other mainstream TypeScript options and plain SQL
- frontend: the chosen framework against a single-page app and against server-rendered templates
- progress delivery: Server-Sent Events against polling and WebSocket
- MCP transport and auth: stateless Streamable HTTP with bearer tokens against stdio and against OAuth 2.1
- file storage: a named Docker volume behind a storage interface for the first version, with the migration path to S3-compatible object storage written down
- monorepo tooling

A3. The queue ADR states the delivery guarantee (at least once), what makes a retried chunk free of double billing, and what happens to a job whose worker was killed.

A4. The file storage ADR names the trigger for moving to object storage and lists what changes in code when that happens.

A5. `docs/adr/README.md` indexes the ADRs with one line each. → command: every file under `docs/adr/` except the template appears in the index

## Out of scope

Decisions that depend on the investigations (provider, transcript source, PDF library, upload scanning). Those ADRs are written by the investigation tickets.

## Open questions

- Agents runtime: the assessment names the Python package `openai-agents`. The JavaScript SDK keeps one runtime and one container; a Python worker matches the named package literally. The owner decides.
