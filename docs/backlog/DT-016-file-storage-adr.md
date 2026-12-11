---
id: DT-016
title: Record the file storage choice with its run
status: proposed
priority: P1
size: S
risk: low
epic: EP-00
depends_on: [DT-002]
owns: [docs/adr/0010-*, tools/probes/volume/**, docs/decisions/DT-016.md, docs/prompts/DT-016.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Where uploaded and produced files live in the first version is on record with the alternatives, the trade-offs and a run that shows the chosen option surviving a kill.

## Context

DECISIONS.md, "Files on a Docker volume first": files live on a named volume behind a storage interface, and moving to object storage is a driver change. This project also requires that the official NestJS storage package is used for that interface although it is new, and that every record rests on a run anyone can repeat. The template and the checker come from DT-002.

Record in this ticket: 0010 a named Docker volume behind a storage interface, against object storage from the first version and against bytes in the database.

The implementation is DT-017, which depends on this record.

## Acceptance

A1. The system shall contain accepted record 0010 that passes the checker from DT-002 and compares the three options in Context. → command: `node tools/adr/check.mjs` exits 0 and lists record 0010 as accepted

A2. When `tools/probes/volume/run.sh` is run, the system shall write a file to a named volume as a non-root user, kill the container, start it again and print that the sha-256 read back equals the one written, and shall print what is left at the final name when the writer is killed in the middle of a write made straight to that name and in the middle of a write made to a temporary name and renamed. → command: `tools/probes/volume/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0010` reports no difference

A3. The system shall state in record 0010 the trigger for moving to object storage, the list of code changes that move needs, and the first-version trade-offs: one host, no replication, a quota check before an upload is accepted. → command: `node tools/adr/check.mjs --require 0010 trigger,code-changes,single-host,quota` exits 0

## Test plan

Before the probe this ticket brings in is committed, the entry gate of DT-002 is run on it (`node tools/adr/entry-gate.mjs tools/probes/volume`, DT-002 A4), and its output is committed in `docs/decisions/DT-016.md`.

The probe starts its own container, records its id and stops it by that id. The kill in the middle of a write is made with SIGKILL on the recorded container id while a large file is being streamed.

Mutation for A2, part of the run itself: the write made straight to the final name is the mutant, and the run prints a partial file at that name for it and nothing for the write through a temporary name.

The second half of A2 is the evidence for the write rule DT-017 implements: a temporary name, a sync and a rename.

## Out of scope

The storage package (DT-017). Quarantine volumes (DT-050).

## Open questions

- Whether the storage package's own object storage driver is exercised in the run. Default: no, the record lists it under Not tested; a deployment target with more than one API instance would change it.
