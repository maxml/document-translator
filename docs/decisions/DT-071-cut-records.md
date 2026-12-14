section: What was cut or left outside

### Planned records, prototypes and suites that were cut

These were planned in the backlog and are cut from this delivery, for time against the end-to-end path. None of them changes what the service does; each would have recorded or checked a choice that the code already makes.

- The screen prototype (DT-004): no screen inventory, no clickable prototype, no message draft and no prototype checks. The screens were built straight in `apps/web` from `packages/ui`; `docs/design` holds only the brand notes and the messages.
- The product acceptance suite (DT-072, `tools/acceptance`). It is replaced by the three acceptance criteria at the top of the README, each pinned by named package tests, and by the end-to-end suites under `e2e/`. What the suite would have added and nothing else covers: one command over a corpus of a Markdown file, a subtitle file and a PDF, a whole-stack kill during a PDF job, and the subtitle timing check (subtitles are cut anyway).
