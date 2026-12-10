---
id: DT-072
title: State three product acceptance criteria of our own and prove each with one command
status: proposed
priority: P0
size: S
risk: low
epic: EP-07
depends_on: [DT-031, DT-039, DT-047, DT-065]
owns: [tools/acceptance/**, docs/decisions/DT-072.md, docs/prompts/DT-072.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

The three promises this product makes to its audience are written as checks that pass or fail, and one command runs all three.

## Context

The brief, under product judgment: "Write your own three acceptance criteria and meet them."

DECISIONS.md, "Who this is for": the audience runs one YouTube channel in several languages. For them a translation is useful only if the facts in it are intact, if it arrives even when something restarts, and if it can go back onto the video.

The three criteria follow from that.

First, facts survive. Machine translation changed numbers, units and product names in our runs. A wrong price or a wrong version number in a published video is worse than an untranslated sentence.

Second, a restart costs nothing twice. The brief's reviewers kill the containers mid-translation.

Third, timings survive. A transcript that comes back without its timestamps cannot be put on the video.

Each criterion is already enforced inside a ticket (DT-058 and DT-024, DT-047, DT-031). This ticket runs them from the outside, on documents a user would bring, through the public API only.

The third criterion starts from an uploaded subtitle file. That is the path every user has, whether or not a video site lets the service fetch captions, and it keeps this suite independent of the YouTube link path.

## Acceptance

A1. When every document of the acceptance corpus (a Markdown file with tables and code, a subtitle file, a PDF) is translated through the public API, the system shall return for every block either a translation whose numbers, units, URLs, code spans and identifiers equal the source as a multiset, or the source text with the flag `kept_source` listed in the status resource, and the count of blocks that are neither shall be zero. → command: `tools/acceptance/run.sh facts` exits 0 and prints the counts of accepted, flagged and violating blocks

A2. When the stack is killed with `docker compose kill` during the translation of a Markdown file and of a PDF and started again, the system shall finish each job or fail it with a specific code within the stated deadline, and the ledger shall hold at most one settled event with a success status per logical call, which is a unit and stage for the Markdown file and a bridged block and stage for the PDF. → command: `tools/acceptance/run.sh restart` exits 0 and prints the number of calls and the number of logical calls paid for twice, which is zero

A3. When an SRT file is uploaded, translated and downloaded as SRT and as VTT, the system shall return the same number of cues as the source, and the start and end of every cue shall equal the source to the millisecond. → command: `tools/acceptance/run.sh timings` exits 0 and prints the cue count and the count of changed timings, which is zero

## Test plan

The suite talks to a running compose stack through the REST API with an account it registers. The translation engine is the real container. The model provider is the fake unless a key is present; the three criteria hold in both cases.

The checker for A1 is written in this folder and does not import the product's own check, so a defect in the product's check does not hide itself.

A2 reads the ledger through the cost report route or command that DT-064 ships when it exists and through the status resource's call counts before that; it never opens the database.

The subtitle fixture of A3 is written for this repository, has 200 cues, and includes cues that touch each other and one cue longer than the line limit, so the layout rule of DT-031 runs inside the suite.

Mutation for A1: make the product accept every block without the check (a patch file kept in `tools/acceptance/mutations/`, applied to a temporary copy of the repository); the facts run goes red.

Mutation for A2: apply the patch that skips the settled-success lookup before a call; the restart run goes red with units paid for twice.

Mutation for A3: apply the patch that renumbers cues without copying timings; the timings run goes red.

## Out of scope

Translation quality as a score (DT-060). Latency (DT-061). Captions fetched from a link (DT-032 has its own tests).

## Open questions

- Whether these three are the right promises. Default: the three above, because each maps to a failure this audience would notice on a published video; a different audience statement in DECISIONS.md would change them.
- Whether the PDF half of A2 could land earlier, without the PDF recovery ticket. Default: no; this ticket depends on DT-065, because a restart criterion that covers only Markdown would not be the product's promise. A decision to state the criterion for Markdown only would remove that dependency.
