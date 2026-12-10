---
id: DT-013
title: Investigate handling of untrusted uploads and a file attack test plan
status: proposed
priority: P0
size: M
risk: high
epic: EP-01
depends_on: []
owns: [docs/research/untrusted-uploads.md, docs/research/file-attack-plan.md, docs/adr/**]
must_not_touch: []
---
## Goal

Define how a file whose safety is unknown is received, inspected and parsed so that a hostile file can damage nothing outside a locked area, and define the attack files the service is tested against.

## Context

Validation is wanted at every layer: the HTTP edge, the stored bytes, the parser, the text sent to the model, and the output file. An upload is held in quarantine until it passes inspection. A file that fails is deleted, and the account that sent a file confirmed as malicious is blocked.

Reviewers will upload a corrupt file, an oversized file and an unsupported type. A broken file is an honest mistake and must produce a specific error and leave the user able to continue. Blocking is reserved for confirmed malicious content. The report must draw this line precisely.

The text extracted from a document is untrusted input to the model. It can carry instructions aimed at the translator.

## Acceptance

A1. The report compares open source options for each layer: content type detection from bytes, malware scanning that runs inside the stack with no outbound call, PDF structural validation and active content detection, and isolation of the parser (separate container or process with no network, read-only file system, dropped capabilities, memory and time limits). For each option: licence, image size, start time, and a live run against a benign and a hostile sample.

A2. The quarantine flow is specified as a state machine: received, quarantined, inspected, released or rejected, with what is stored at each state, who may read it, and when bytes are deleted.

A3. The rule for blocking an account is written as a table: finding, verdict (reject only, or reject and block), how the user is told, and how a block is lifted.

A4. The attack plan lists the files to build or obtain and the expected result for each: wrong extension, polyglot file, zip bomb and decompression bomb inside a PDF stream, PDF with JavaScript or launch actions, malformed cross-reference table, deeply nested objects, 400-page file, scanned PDF with no text layer, encrypted PDF, path traversal in the file name, the standard antivirus test file, and a document whose text contains instructions for the model.

A5. The plan names the test tools to run against the upload endpoint and the limits to verify: request size, concurrent uploads, slow upload, and repeated uploads from one account.

A6. Prompt injection handling is specified: how document text is fenced in the prompt, that the translating model has no tools, and what output checks run before the result is stored.

A7. An independent reviewer from a different model family fact-checks the report, and each finding is ruled on with a reason.

A8. ADRs record the quarantine design and the parser isolation choice.

## Must not

Download live malware. Only the standard antivirus test file and hand-built hostile samples are used. Run any attack tool against a host other than the local stack.

## Open questions

- Accounts: the assessment does not require sign-in. Blocking needs an identity. Options are an API token per client or a session. The owner decides how much identity the first version carries.
