---
id: DT-010
title: Investigate a free or trial LLM provider usable behind the OpenAI interface
status: proposed
priority: P0
size: M
risk: low
epic: EP-01
depends_on: []
owns: [docs/research/llm-provider.md, docs/adr/**]
must_not_touch: []
---
## Goal

Know which provider the service is developed against at near zero cost, and what it takes to switch to the real OpenAI API that the assessment requires, without changing code.

## Context

The assessment asks for the real OpenAI API behind an interface, and for a measured cost per document. Development should not burn paid quota. Sending the text piece by piece is acceptable, so per-request size limits are not a blocker by themselves.

The agent stage must run on the OpenAI Agents SDK with tool calling, so a candidate has to support tool calls through an OpenAI-compatible endpoint.

## Acceptance

A1. The report compares at least four candidates on: free quota or trial size, rate limits per minute and per day, context and output limits, tool calling support through an OpenAI-compatible endpoint, structured output support, terms on data retention, and whether a card is required.

A2. Each number in the comparison links to a primary source that was fetched on the day of the investigation. No number comes from a search summary alone.

A3. The top candidate is proven with a live call: one translation of a 500-word passage and one tool call through the Agents SDK, with request and response saved as evidence.

A4. The report states what breaks or changes when the base URL and key are switched to OpenAI, and gives the list price arithmetic for one 20-page document on the cheapest suitable OpenAI model.

A5. An independent reviewer from a different model family fact-checks the report, and each finding is accepted, amended or rejected with a reason.

A6. An ADR records the choice of the development provider and the default production model.

## Must not

Sign up for any service or enter payment details. Sign-ups are done by the owner.

## Open questions

- The key from the assessment link was not retrievable. Whether to ask the company for a new one is the owner's decision; this investigation proceeds either way.
