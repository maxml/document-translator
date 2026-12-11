# Backlog

One file per ticket, named `DT-NNN-<slug>.md`. `INDEX.md` lists every ticket by epic. Numbers are never reused.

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

- `status`: `proposed`, `ready`, `in_progress`, `in_review`, `done`, `blocked`, `dropped`. A ticket that is written down and not scheduled stays `proposed` with priority `P3` and the word "deferred" in its title.
- `priority`: `P0` to `P3`.
- `size`: `S` (up to 3 acceptance items), `M` (4 to 8), `L` (more than 8, split it).
- `risk`: `high` when the ticket touches untrusted input, secrets, money, or anything public. A `high` ticket needs a "Must not" section.
- `owns`: what the ticket may create or change. `must_not_touch`: what it leaves alone.

Ownership has one exception to "one path, one ticket", the takeover. A ticket that sets up a tree (DT-001 for `apps/**`, `compose/**` and the first packages, DT-004 for the screen inventory, DT-040 for the upload route) owns what it creates until another ticket that depends on it names a narrower path of that tree in its own `owns`. From the moment the second ticket starts, that path belongs to it alone, and the first ticket no longer changes it. `INDEX.md` lists every takeover by path. Two tickets that do not depend on each other never own the same path.

A check judges only files that can comply. It enters CI in the ticket where the files it judges exist and can pass, or it treats the files of a ticket that has not landed as pending, which it decides from the presence of that ticket's decision fragment `docs/decisions/DT-NNN.md`. A check never requires a later ticket to edit a file it does not own. A check that cannot be made sound in CI (one that needs the full history, or a file kept outside the repository) is run by hand in the ticket that owns it, and its output is committed in that ticket's decision fragment.

Sections, in this order: Goal, Context, Acceptance, Test plan, Must not, Out of scope, Open questions. Leave out a section that has nothing to say.

Acceptance items are numbered `A1.`, `A2.` and so on. Each one states an observable property and ends with how it is checked: `→ test: <file::name>` or `→ command: <command and passing value>`.

The description holds the problem statement only. Results and measurements are recorded outside the ticket text.

## Decision and prompt fragments

Every ticket owns two fragment files, `docs/decisions/DT-NNN.md` and `docs/prompts/DT-NNN.md`. A ticket that makes a choice, cuts something, measures a number, or rejects or corrects a piece of generated work writes it into its fragment in the same change. The decision fragment is mandatory and is added no later than the ticket's last commit: a ticket with nothing to record writes one line that says so, because the checks that wait for a ticket read the presence of exactly that file as "this ticket has landed". The prompt fragment is written when there is something to record. The first line of a ticket's fragment is `section: <a second-level heading of the root file>` or `section: none`; a `none` fragment is kept as a record and is not assembled into the root file.

A ticket that commits text in a language other than English (a sample document, a fixture, the output of a run) also owns `docs/sample-paths/DT-NNN.json`, a list of the paths inside its own files that hold such text. Those files together are the one registry of where non-English text may live (DT-001 A8). The file belongs to the ticket by its name and is not repeated in `owns`. `DECISIONS.md` and `PROMPTS.md` in the repository root are assembled from the fragments by a generator and are not edited by hand.
