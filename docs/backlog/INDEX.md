# Backlog index

Tickets with a link have a file. The rest are planned: their scope is one line here, and the full ticket is written after the investigation it depends on and the owner's scope decision.

## EP-00 Foundation

| ID | Title | Status | Depends on |
| --- | --- | --- | --- |
| [DT-001](DT-001-bootstrap-repository.md) | Bootstrap the repository skeleton | proposed | |
| [DT-002](DT-002-technology-adrs.md) | Record the technology choices as comparison ADRs | proposed | |
| [DT-003](DT-003-architecture-diagrams.md) | Add architecture diagrams rendered with archify | proposed | DT-001, DT-002 |

## EP-01 Investigations

| ID | Title | Status | Depends on |
| --- | --- | --- | --- |
| [DT-010](DT-010-investigate-llm-provider.md) | Investigate a free or trial LLM provider usable behind the OpenAI interface | proposed | |
| [DT-011](DT-011-investigate-youtube-transcripts.md) | Investigate how to obtain a timed transcript from a YouTube video | proposed | |
| [DT-012](DT-012-investigate-chunking-and-context.md) | Investigate chunking and document context for coherent translation | proposed | DT-010 |
| [DT-013](DT-013-investigate-untrusted-uploads.md) | Investigate handling of untrusted uploads and a file attack test plan | proposed | |
| [DT-014](DT-014-investigate-pdf-roundtrip.md) | Investigate PDF extraction and regeneration that keeps the layout | proposed | |

## EP-02 Core pipeline (planned)

| ID | Scope | Depends on |
| --- | --- | --- |
| DT-020 | Data model: document, job, chunk, and an append-only ledger with a reserved event before each model call and a settled event after it | DT-002 |
| DT-021 | Durable queue and worker: claim with a lease, recover jobs after a kill, bounded retries, a dead state with a reason | DT-020 |
| DT-022 | Model gateway: provider interface, a fake for tests, one retry layer, error classification, token and cost accounting, a cost cap per document | DT-010, DT-020 |
| DT-023 | Chunker and per-chunk document context | DT-012, DT-020 |
| DT-024 | Translation stage and the agent stage built on the OpenAI Agents SDK with tools | DT-022, DT-023 |
| DT-004 | Clickable prototype of every screen next to the design document, reviewed before any UI is built | DT-003 |
| DT-025 | Hosted fallback translation engine behind the same adapter, enabled only when its key is configured | DT-022 |
| DT-026 | User glossary: a table of correct terms, protected before the engine and corrected conservatively after it, with its version in the memoize key | DT-022 |
| DT-027 | One internal document structure that every input is converted into, and output written back in the structure the user supplied | DT-020 |

## EP-03 Formats (planned)

| ID | Scope | Depends on |
| --- | --- | --- |
| DT-030 | PDF adapter: extract, write back, detect scanned and encrypted files | DT-014 |
| DT-031 | Subtitle adapter (SRT and VTT) as the second format, timestamps preserved | DT-030 |
| DT-032 | YouTube intake: URL to subtitle file through a wrapped external tool | DT-011, DT-031 |
| DT-033 | Link to your own video: the channel owner authorizes access through the official YouTube API, everyone else uploads a file | DT-032 |
| DT-034 | Speech recognition for videos with no captions (deferred; the first version rejects them with a clear message) | DT-032 |
| DT-035 | Verify the YouTube link path from a cloud address and decide what to do if it is blocked (deferred; the first version states the limitation and offers file upload) | DT-032 |

## EP-04 Front doors (planned)

| ID | Scope | Depends on |
| --- | --- | --- |
| DT-040 | REST API: create job answers 202 with a status resource, idempotency key, problem details errors, progress events | DT-021 |
| DT-041 | Web UI with Stark branding: upload, progress, specific errors, download, history | DT-040 |
| DT-042 | MCP server on the same core with bearer token auth, and the README recipe to verify it | DT-040 |

## EP-05 Safety (planned)

| ID | Scope | Depends on |
| --- | --- | --- |
| DT-050 | Upload validation at every layer, quarantine, deletion of rejected files, account block on confirmed malicious content | DT-013 |
| DT-051 | Prompt injection defence: fenced document text, output checks | DT-013, DT-024 |

## EP-06 Evidence (planned)

| ID | Scope | Depends on |
| --- | --- | --- |
| DT-060 | Golden dataset and one quality metric, run by hand or on the server, never in CI | DT-024 |
| DT-061 | Load test: two users and a 200-page document at once, p95 latency, cost per document | DT-041 |
| DT-062 | File attack suite from the investigation plan | DT-050 |
| DT-063 | Observability: structured logs with a trace id, health endpoints, metrics, an on-call runbook | DT-021 |

## EP-07 Delivery

| ID | Title | Status | Depends on |
| --- | --- | --- | --- |
| DT-070 | README, PROMPTS.md and DECISIONS.md (planned) | | all |
| [DT-099](DT-099-final-compliance-audit.md) | Audit the finished repository against the assessment and publish it | proposed | all |
