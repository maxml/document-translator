---
id: DT-034
title: Recognise speech for videos without captions (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-03
depends_on: [DT-032]
owns: [services/speech/**, compose/speech.yml, tools/e2e/speech/**, docs/decisions/DT-034.md, docs/prompts/DT-034.md]
must_not_touch: [services/transcript-fetch/**]
---
## Goal

Deferred: not scheduled before submission. A video or audio file with no captions gets a timed transcript from a speech recognition service that runs as an optional part of the stack.

## Context

The first version refuses a video without captions, and speech recognition is kept as this ticket for later.

What the first version does instead: a link to a video without captions fails with `no_captions` and a message that offers file upload (DT-032).

A first measurement of a small open model on a processor under load gave roughly one hour of work per hour of audio, far from the vendor's benchmark, with a model of about half a gigabyte. The cost in disk, time and download of audio is why this is optional and off by default.

## Acceptance

A1. Where the speech profile is not enabled, the system shall start with `docker compose up --build` exactly as before, pull no speech image and no model, and keep answering `no_captions` for a video without captions. → command: `tools/e2e/speech/off.sh` exits 0 after the stack is healthy and `docker compose ps` lists no speech service

A2. Where the speech profile is enabled, when a job has no caption track, the system shall produce a transcript document whose blocks carry timing through the same structure as DT-032, with the recognition run as a queue job that resumes after a kill without recognising finished segments again. → test: services/speech/test/transcribe.int.spec.ts::an audio fixture becomes timed segments and a killed run resumes

A3. The system shall publish the measured minutes of processing per hour of audio, with the machine and its load, in the service's own README, taken from a run a command can repeat. → command: `tools/e2e/speech/measure.sh` exits 0 and prints the ratio that the README states

## Test plan

A short public-domain audio sample is the fixture. The model version is pinned and its checksum recorded.

Mutation for A1: remove the profile key from the compose fragment; the off script lists a speech service and fails.

Mutation for A2: drop the per-segment ledger lookup; the resume test counts repeated segments.

## Must not

Enable the profile by default. Download audio from a video site in the first version of this ticket. Send audio to a hosted service without an explicit setting.

## Out of scope

Quality evaluation of recognition. Restoring punctuation. Speaker labels.

## Open questions

- Audio source. Default: an audio or video file the user uploads. Fetching audio by link is left out, because the site's terms restrict downloads; a written permission for the user's own channel (the path of DT-033) would change it.
- Local model or hosted service. Default: a local open model in the optional profile, so no new external data flow appears.
