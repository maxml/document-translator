---
id: DT-011
title: Investigate how to obtain a timed transcript from a YouTube video
status: proposed
priority: P1
size: M
risk: low
epic: EP-01
depends_on: []
owns: [docs/research/youtube-transcripts.md, docs/adr/**]
must_not_touch: []
---
## Goal

Pick a public tool or service that returns a timed transcript for a YouTube URL, and define the thin adapter the service wraps around it.

## Context

The product is aimed at people who run the same channel in several languages: one video, a separate channel per language. For them the document to translate is the subtitle track. The service takes a video URL, obtains the transcript, and from there the text goes through the same pipeline as an uploaded file.

The external tool is not trusted to be available or stable. The adapter around it owns the timeout, the error classification, the cache of fetched transcripts and the health signal, so a failure of the tool surfaces as a specific error on the job and never as a hang.

## Acceptance

A1. The report compares at least three options, including a self-hosted open source tool and a hosted API, on: transcript source (creator captions, auto captions, speech recognition), output formats with timestamps, behaviour when a video has no captions, rate limiting and blocking from datacenter addresses, licence, cost, and how it runs inside a container.

A2. Each option is run against the same five videos: one with creator captions, one with auto captions only, one with no captions, one longer than two hours, one that is private or removed. The result of each run is saved as evidence.

A3. The report states the failure modes observed and maps each to an error the user would see.

A4. The adapter contract is written down: input, output segments as start, end and text, timeout, retry policy, cache key, health check.

A5. An independent reviewer from a different model family fact-checks the report, and each finding is ruled on with a reason.

A6. An ADR records the choice and what was rejected.

## Must not

Download video or audio beyond what the chosen option needs for the five test runs. Use any account credentials or cookies.

## Open questions

- Whether videos with no captions are rejected with a clear message or sent to speech recognition. Speech recognition adds cost and a second provider.
