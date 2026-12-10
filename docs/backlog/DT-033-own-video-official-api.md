---
id: DT-033
title: Let a channel owner link their own video through the official API (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-03
depends_on: [DT-032]
owns: [packages/transcripts/src/official-api/**, docs/decisions/DT-033.md, docs/prompts/DT-033.md]
must_not_touch: [services/transcript-fetch/**]
---
## Goal

Deferred: not scheduled before submission. A channel owner authorizes access to their own videos through the official YouTube API and gets captions by link on any machine, including a cloud address.

## Context

This project requires a separate ticket for this path: the channel owner of a video gives a link to their own video through the official route, OAuth to the YouTube Data API, and everyone else gives a file. This is that ticket. The requirement fixes that the ticket exists and what it covers; when it is worked is the first open question below. DECISIONS.md, "A YouTube link may not work from a cloud machine": the keyless link path may be blocked on a cloud address, and this path is the one that would not be.

What the product does until this ticket is done: the link path of DT-032 with its `source_blocked` message, and file upload, which always works. DECISIONS.md lists this ticket under what three more weeks would add.

The official caption download requires permission to edit the video's captions, so it works only for the authorizing channel's own videos, and each download costs daily quota.

## Acceptance

A1. When a signed-in user completes the consent flow, the system shall store the refresh token encrypted at rest, tied to that account, and a reader shall list the connected channel and let the user revoke it, after which the stored token is gone. → test: packages/transcripts/src/official-api/connection.int.spec.ts::a connection is listed, used and removed on revoke

A2. When a connected user submits a link to a video of their own channel, the system shall download the original caption track through the official API and produce the same transcript document as DT-032 does for that track, and for a video of another channel it shall answer with a specific code that offers file upload. → test: packages/transcripts/src/official-api/download.spec.ts::own video yields the transcript and a foreign video is refused with a code

A3. If the API answers that the daily quota is used up or the grant was withdrawn, then the system shall fail the job with a specific code for each case, make no retry, and store nothing in the transcript cache. → test: packages/transcripts/src/official-api/errors.spec.ts::quota and withdrawn grant have their own codes and no retry

## Test plan

Tests run against recorded API responses. One manual run with a real channel is recorded under the evidence folder when the ticket is picked up.

Mutation for A1: store the token in plain text; the connection test reads it back from the table and goes red.

Mutation for A3: retry on the quota answer; the errors test counts a second call.

## Must not

Request a wider scope than caption access to the user's own videos. Log tokens. Use the connection of one account for a job of another.

## Out of scope

The keyless link path (DT-032). Publishing translated captions back to the video.

## Open questions

- When this ticket is scheduled. Default: after submission, because it needs a cloud project with the API enabled, a consent screen and a channel owner's sign-in, none of which exist yet. A project with the API enabled being available before the deadline would move it into the schedule after DT-032.
- Whether to upload the translated track back to the video. Default: no, download only.
