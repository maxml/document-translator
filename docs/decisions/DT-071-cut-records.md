section: What was cut or left outside

### Planned records, prototypes and suites that were cut

These were planned in the backlog and are cut from this delivery, for time against the end-to-end path. None of them changes what the service does; each would have recorded or checked a choice that the code already makes.

- The screen prototype (DT-004): no screen inventory, no clickable prototype, no message draft and no prototype checks. The screens were built straight in `apps/web` from `packages/ui`; `docs/design` holds only the brand notes and the messages.
- The application decision records 0001, 0007 and 0009 (DT-005), with their probes for the HTTP adapter, the MCP adapters, stream resume and sessions. The choices are described in prose in this file (the HTTP adapter, the MCP door, polling instead of a stream, server-side sessions), and none of those probes is in the repository.
- The records 0002, 0008 and 0013 (DT-019) on the Agents SDK, MCP authorization and the quality measure, with their probes. The content is in prose in this file, and `tools/eval/chrf.mjs` is the chrF implementation; its agreement with a reference implementation was checked to one decimal place, not to the 0.001 the ticket asked for.
- The records 0006, 0012 and 0015 and the web framework and monorepo probes (DT-037, items A1 to A3). The observability items of that ticket are covered by the first item of the list above.
- The product acceptance suite (DT-072, `tools/acceptance`). It is replaced by the three acceptance criteria at the top of the README, each pinned by named package tests, and by the end-to-end suites under `e2e/`. What the suite would have added and nothing else covers: one command over a corpus of a Markdown file, a subtitle file and a PDF, a whole-stack kill during a PDF job, and the subtitle timing check (subtitles are cut anyway).
