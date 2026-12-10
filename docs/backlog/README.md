# Backlog

One file per ticket, named `DT-NNN-<slug>.md`. `INDEX.md` lists every ticket by epic, including planned tickets that have no file yet. Numbers are never reused.

## Ticket format

Each file starts with a front matter block. Values are plain `key: value` lines, lists are written on one line in brackets, and there are no comments inside the block, so the block can be read line by line without a YAML parser.

```
---
id: DT-001
title: Imperative one-liner
status: proposed
priority: P1
size: S
risk: low
epic: EP-00
depends_on: []
owns: [path/or/glob]
must_not_touch: []
---
```

Field values:

- `status`: `proposed`, `ready`, `in_progress`, `in_review`, `done`, `blocked`, `dropped`. Only the owner moves a ticket to `ready`.
- `priority`: `P0` to `P3`.
- `size`: `S` (up to 3 acceptance items), `M` (4 to 8), `L` (more than 8, split it).
- `risk`: `high` when the ticket touches untrusted input, secrets, money, or anything public. A `high` ticket needs a "Must not" section.
- `owns`: what the ticket may create or change. `must_not_touch`: what it leaves alone.

Sections, in this order: Goal, Context, Acceptance, Test plan, Must not, Out of scope, Open questions. Leave out a section that has nothing to say.

Acceptance items are numbered `A1.`, `A2.` and so on. Each one states an observable property and ends with how it is checked: `→ test: <file::name>` or `→ command: <command and passing value>`.

The description holds the problem statement only. Results, measurements and review notes are recorded outside the ticket text.
