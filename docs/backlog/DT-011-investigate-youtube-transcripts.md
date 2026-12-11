---
id: DT-011
title: Record how a timed transcript is obtained from a YouTube link
status: proposed
priority: P1
size: M
risk: low
epic: EP-01
depends_on: [DT-002]
owns: [docs/adr/0018-*, tools/probes/transcripts/**, docs/research/transcripts/**, docs/decisions/DT-011.md, docs/prompts/DT-011.md]
must_not_touch: [apps/**, packages/**, services/**]
---
## Goal

The choice of the tool that turns a video link into a timed transcript is on record with the alternatives that were run, the failure modes seen, and an honest statement of where the link path does not work.

## Context

DECISIONS.md, "Who this is for": the product is for people who run one YouTube channel in several languages, and their document is the transcript. A YouTube link is an input that yields a Markdown file. DECISIONS.md, "A YouTube link may not work from a cloud machine": the README says plainly that YouTube blocks addresses of cloud providers, that a link may fail on a cloud machine, and that file upload is then the path that works. DECISIONS.md, "Our own translation engine, because YouTube's auto-translated captions cannot be relied on": requests for auto-translated captions were refused with HTTP 429 three times out of three.

Three neighbouring paths are separate tickets: a channel owner linking their own video through the official API (DT-033), speech recognition for videos with no captions, which the first version refuses (DT-034), and verifying the link path from a cloud address (DT-035).

The implementation (DT-032) pins the tool this record names, so it depends on this ticket.

Record 0018 compares the keyless caption extractors that were run against the same five videos (creator captions, auto captions only, no captions, longer than two hours, unavailable), a hosted transcript API, and the official data API, on: what each returns, how it fails, licence, release rhythm, and what it needs to run in a container.

All runs were made from a residential address. The record says that, and makes no claim about a data-centre address.

## Acceptance

A1. The system shall contain accepted record 0018 that passes the checker from DT-002 and names the chosen tool with its exact pinned version and the registry read date. → command: `node tools/adr/check.mjs` exits 0 and lists 0018 as accepted

A2. When `tools/probes/transcripts/run.sh --recorded` is run, the system shall replay the recorded responses of each tool for the five videos and print the result table of the record; with `--live` it shall repeat the calls against the live site by hand. → command: `tools/probes/transcripts/run.sh --recorded` exits 0, and `node tools/adr/check.mjs --compare-output 0018` reports no difference

A3. The system shall state in record 0018 what was observed about auto-translated captions (the request counts and the status code, with the saved output linked) and shall name no cause for it. → command: `node tools/adr/check.mjs --require 0018 auto-translated-observation` exits 0

A4. The system shall state in record 0018 that the runs were made from a residential address only, that the tool's maintainers report blocking of cloud provider addresses, and that file upload is the path that always works. → command: `node tools/adr/check.mjs --require 0018 residential-only,cloud-blocking,upload-fallback` exits 0

A5. The system shall scope the statement about the tool's JavaScript runtime to the caption path that was run, and shall state the risk the platform's terms carry for automated access under Consequences as a risk this project accepts. → command: `node tools/adr/check.mjs --require 0018 runtime-scope,terms-risk` exits 0

A6. The system shall give in record 0018 the adapter contract the implementation follows: input, output segments with start, end and text in milliseconds, the closed error list, what is cached and what is never cached, the timeout and the retry rule. → command: `node tools/adr/check.mjs --require 0018 adapter-contract` exits 0

## Test plan

The research report behind this ticket, with its sources, is kept under `docs/research/transcripts/` and is listed with the rerun command of its probe by the research index (DT-002 A4). Before the files this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-011.md`. Caption samples in a language other than English sit under `tools/probes/transcripts/samples/`, which this ticket lists in `docs/sample-paths/DT-011.json`.

The recorded mode needs no network and runs in CI. The live mode is a manual command, because a scheduled call to the live site from CI can get the address blocked.

Recorded responses contain captions only. No video and no audio is stored.

Mutation for A2: change the status in one recorded response; the comparison with the record's table reports the difference and exits non-zero.

## Must not

Download video or audio. Use account credentials or cookies. Call the live site from CI.

## Out of scope

The implementation (DT-032). The separate paths (DT-033, DT-034, DT-035).

## Open questions

- Whether the live mode is run again before submission. Default: yes, once, by hand from a home address, and the date of that run is written into the record; a release of the tool between the two runs would also move the pin.
