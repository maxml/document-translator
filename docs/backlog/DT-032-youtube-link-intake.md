---
id: DT-032
title: Accept a YouTube link and turn its captions into a transcript document
status: proposed
priority: P1
size: M
risk: high
epic: EP-03
depends_on: [DT-011, DT-036, DT-045, DT-057, DT-059]
owns: [services/transcript-fetch/**, compose/transcript-fetch.yml, packages/transcripts/**, apps/worker/src/fetch-transcript/**, packages/intake/src/sources/youtube/**, packages/formats/src/adapters/markdown/transcript-profile/**, packages/config/src/slices/transcripts.ts, packages/shared-types/src/errors/transcripts.ts, packages/shared-types/src/errors/transcripts.messages.json, tools/e2e/transcript-fetch/**, docs/decisions/DT-032.md, docs/prompts/DT-032.md]
must_not_touch: [packages/formats/src/adapters/subtitles/**]
---
## Goal

A user pastes a YouTube link on either door and the service turns the video's original caption track into a timed transcript document, or says exactly why it could not and offers file upload.

## Context

DECISIONS.md, "Who this is for": the audience runs one YouTube channel in several languages. A YouTube link is an input that yields a Markdown transcript. The transcript Markdown has one line per segment with a timecode, `##` per chapter and metadata on top, and it is converted into the one internal structure like any other input.

DECISIONS.md, "A YouTube link may not work from a cloud machine": YouTube blocks addresses of cloud providers, so a link may fail on a cloud machine and file upload is the path that always works. DECISIONS.md, "Our own translation engine, because YouTube's auto-translated captions cannot be relied on": requests for auto-translated caption tracks were refused with HTTP 429 three times out of three while the original track downloaded each time, so only the original track is fetched and translation is done by our own engine. A video without captions is refused in the first version. Speech recognition, the official API path for a channel owner and the check from a cloud address are separate tickets (DT-034, DT-033, DT-035).

The intake package refuses the YouTube variant of the source until a handler claims the kind (DT-045). This ticket claims it by adding the directory `packages/intake/src/sources/youtube/` to the sources barrel; it edits no other file of that package, and both doors accept the link from that moment.

The fetch is done by an existing public tool in a side container. Which tool and which pinned version are recorded in ADR 0018 (DT-011), with the run in `tools/probes/transcripts/`. The fetch is a queue item of the kind `transcript-fetch`. The handler directory `apps/worker/src/fetch-transcript/` exports that kind with its handler and its deadline, and the worker barrel registers it; no file of the queue package is edited. The deadline and the fetch timeout are read from `packages/config/src/slices/deadlines.ts`, so a fetch that is still alive is not handed to a second worker (DT-057).

The tool runs as a child process inside the side container, and the worker is in another container, so the worker cannot stop it by a process id of its own. The fetch therefore follows the run rule of DT-059 with the same supervisor and the same `runs` table: the handler commits a run row with a random token in the state `requested` before it asks the side container's supervisor to spawn; the supervisor passes the token to the child and records the pid and start time against it; at the timeout a run is ended by its token. The row records the item id and the retry count of the attempt that requested the fetch, and the reap function of DT-059 (at worker start, at the run reaper interval and before a spawn request for the same item) ends every fetch whose recorded attempt is no longer the active attempt of its item, while a fetch of the active attempt is never reaped. A worker killed in the middle of a fetch therefore leaves a row and a child that are closed as soon as its item is delivered again.

A fetch makes no ledger call: it calls neither the translation engine nor the model provider and costs nothing per call, so it declares no call stage. Everything durable the handler writes (the run row's state, the stored transcript, the job's move to the next step) goes through `fencedWrite` with the attempt it holds. Our code does not request the user's URL: it reduces the link to the 11-character video id and hands only that to the tool, which builds its own request to a fixed host.

The tool exits 0 when a video has no captions, so the absence of an output file says nothing about the cause. Classification reads the track list from the tool's metadata call.

## Acceptance

A1. If a link has userinfo, another host, a lookalike host, an internal address, a port, a redirect path or control characters, then the system shall refuse it with `invalid_url` before any request is made, and for an accepted link only the 11-character video id shall reach the tool. → test: packages/transcripts/src/url.spec.ts::thirty hostile links are refused and only the id is passed on

A2. When the tool is invoked, the system shall pass an argument array with no shell, accept `lang` only from a closed list, use the tool and version pinned per ADR 0018, and run it as a recorded run: the run row with a random token and the item id and retry count of the requesting attempt is committed before the spawn request, the child carries the token, the supervisor ends the child matched by that token, with pid and start time as recorded, at the fetch timeout, and the reap function of DT-059 A3 ends every fetch whose recorded attempt is not the active attempt of its item, even while another delivery of that item is live, and never a fetch of the active attempt. → test: packages/transcripts/src/invoke.int.spec.ts::a hung child is ended by its token at the timeout, a fetch left by a killed worker is ended once its item is delivered again while the new fetch runs, a fetch of the active attempt is not reaped, and a lang outside the list is refused

A3. The system shall classify every failed fetch as exactly one of `invalid_url`, `video_unavailable`, `no_captions`, `language_not_available`, `source_blocked`, `source_timeout` or `source_failed`, using the track list from the tool's metadata call, and every message shall offer file upload. → test: packages/transcripts/src/classify.spec.ts::captions only in another language give language_not_available and every message offers upload

A4. When a request with the YouTube source is submitted on either door, the system shall accept it through the `youtube` source directory registered in the intake sources barrel, and while two workers are running it shall run the fetch for one video id and language once, as a queue item of the kind `transcript-fetch` with a singleton key, the kind being registered by the handler directory alone; if the account already has as many jobs in flight as its plan allows, then the system shall refuse the link with `translations_at_once_limit` before a fetch item is enqueued. → test: apps/worker/src/fetch-transcript/singleton.int.spec.ts::a link is accepted once the source directory is registered, the kind is known to the worker after the barrel ran, twenty requests for one key from accounts on a seeded test plan with a limit of 20 run one fetch on two workers, and a third link from an account on the free plan with two jobs in flight is refused with translations_at_once_limit before any fetch item is enqueued

A5. When a fetch succeeds, the system shall store the result with the tool version through `fencedWrite` and serve a later request for the same key from the store, a blocked, timed out or unclassified result shall be stored nowhere, and a handler that resumes after its item went to another delivery shall store nothing and get `stale_attempt`. → test: apps/worker/src/fetch-transcript/cache.int.spec.ts::a second request reads the stored transcript after a restart, a blocked result is fetched again, and a paused handler that resumes after another delivery stored the transcript writes nothing

A6. While the fetch container runs, the system shall allow it connections only to the hosts the tool needs, its health check shall make no request outside the container, and the live check against a real video shall exist only as a manual command. → command: `tools/e2e/transcript-fetch/egress.sh` exits 0 after a connection from inside the container to another host fails and the health check passes with the network disconnected, and `node tools/submodules/compose-check.mjs` exits 0 with the fetch service's fragment declaring its `healthcheck` and a `health.probe` label with the service's health address (the grammar of DT-001 A6)

A7. When captions are fetched, the system shall produce a transcript document in the Markdown transcript profile (metadata on top, `##` per chapter, one line per segment with its timecode) whose blocks carry timing, and the rolling-caption fixture shall convert with no word duplicated and no word deleted against its hand annotation. → test: packages/formats/src/adapters/markdown/transcript-profile/profile.spec.ts::auto captions become timed segments without duplication or deletion

A8. The system shall run every acceptance test of the link path against recorded fixtures of the tool's output, and the test setup shall fail any test that opens a connection to the live site. → test: packages/transcripts/src/fixtures.spec.ts::the suite passes with outbound network denied

## Test plan

Recorded fixtures: authored captions with chapters, auto captions only, no captions, captions only in another language, an unavailable id, a blocked response, and a hand-annotated rolling-caption sample. The tool is replaced by a script that replays these. One manual command, documented in the service folder, runs the real tool against a real video; it is not part of any automated suite and not a health probe.

A5 is the reader test for the stored transcript as a durable record: the second request is served from it after a restart and yields the same document.

`source_blocked` is the degraded mode on a cloud address: the job fails with that code and the message offers file upload. This ticket does not claim the link path works from a cloud address (DT-035).

Mutation for A1: pass the user's URL to the tool; the url test goes red.

Mutation for A2: build the command as one shell string; the invoke test goes red on the crafted lang value.

Mutation for A2, the record: commit the run row after the supervisor answered; the case of a worker killed between the two goes red with a child that no row names.

Mutation for A2, the attempt: reap every run row left `requested` or `running` whatever its attempt; the active-attempt case goes red with a fetch ended while its handler waits for it. Second mutation: key the reap on "the item is not held by a live delivery"; the killed-worker case goes red, because the new delivery holds the item and the old fetch child stays alive beside the new one. That case kills only the worker process, by its recorded pid and start time, with the fetch service up.

Mutation for A3: classify by absence of the output file; the other-language fixture is reported as `no_captions` and the test goes red.

Mutation for A4: remove the singleton key; the test counts more than one fetch. Second mutation: delete the source directory and regenerate the barrel; the submission is refused with `unsupported_type` and the test goes red. Third mutation: enqueue the fetch item in the source directory before `submitTranslation` admits the job; the free-plan case goes red on a fetch item left by the refused link.

Mutation for A5: store blocked results; the cache test goes red.

Mutation for A5, the fence: store the transcript in a plain transaction; the paused handler case goes red with a second stored row or an overwritten one.

Mutation for A6: attach the container to the default network; the egress script fails.

## Must not

Request the user's URL from our own code. Fetch auto-translated caption tracks. Download video or audio. Stop a child process found by name or by searching the process list. Start a child before its run row is committed. Edit the queue package or the run package to add the kind or the service. Call the live site from a health check or from CI. Edit a file of the intake package outside `sources/youtube/`.

## Out of scope

Speech recognition for videos without captions (DT-034). The official API path for a channel owner (DT-033). Verifying the link path from a cloud address (DT-035). Subtitle export (DT-031). Restoring punctuation in auto captions.

## Open questions

- The terms of the video site restrict automated access; the risk is the same for every keyless tool. Default: the risk is stated in the README and in DECISIONS.md, and upload is offered in every failure message. A notice from the site or a change of its terms would move the link path behind a setting that is off by default.
- Default caption language when the user gives no source language. Default: the video's original track as reported by the tool's metadata.
- Retention of stored transcripts. Default: 30 days for a success, 1 hour for `no_captions`, 10 minutes for `video_unavailable`.
- Fetch timeout and retry. Default: 45 seconds, held in the deadlines module, one retry for `source_timeout` and `source_failed`, none for `source_blocked`.
