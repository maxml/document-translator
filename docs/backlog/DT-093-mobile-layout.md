---
id: DT-093
title: Make a mobile layout available (deferred)
status: proposed
priority: P3
size: S
risk: low
epic: EP-02
depends_on: [DT-041, DT-076]
owns: [packages/ui/src/layout/**, tools/ui/mobile/**, docs/decisions/DT-093.md, docs/prompts/DT-093.md]
must_not_touch: [apps/api/**, apps/worker/**]
---
## Goal

Deferred: not scheduled before submission. Every screen of the translator can be used on a phone.

## Context

The screens built in this version are designed and checked at desktop width only. Phone-width requirements were taken out of the tickets that are built now (DT-004, DT-069, DT-082) and are collected here.

## Acceptance

A1. When a screen of the inventory is opened at a width of 390 pixels, the system shall show it with no horizontal scrolling, no overlapping elements and every control reachable, for every state that has a story. → command: `tools/ui/mobile/check.sh` exits 0 after opening every story at 390 pixels and measuring overflow and overlap

A2. When the result screen with a side-by-side preview and the chat panel are opened at 390 pixels, the system shall place the parts one under the other. → test: tools/ui/mobile/stacking.spec.mjs::the preview columns and the chat panel stack at phone width

A3. The system shall keep the prototype inventory's states unchanged in number and content at phone width, so that a phone user can do everything a desktop user can. → command: `node tools/ui/inventory-stories.mjs --viewport 390` exits 0

## Out of scope

A native application. The administrator application at phone width.

## Open questions

- Which widths. Default: 390 pixels for phones and the existing desktop width.
