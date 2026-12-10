---
id: DT-051
title: Treat document text as data in every model call
status: proposed
priority: P1
size: M
risk: high
epic: EP-04
depends_on: [DT-080]
owns: [packages/improve/src/fence/**, packages/improve/src/output-checks/**, docs/security/prompt-injection.md, docs/evidence/injection/**, docs/decisions/DT-051.md, docs/prompts/DT-051.md]
must_not_touch: [packages/llm/**]
---
## Goal

Text from an uploaded document or a transcript can say anything, including instructions to the model. The service passes it to the model as fenced data, checks what comes back, and gives the agent no tool that such an instruction could abuse.

## Context

The brief lists "input sanitization" under security and calls the model "occasionally wrong". The documents here come from strangers: a PDF or a caption track can contain a paragraph that tells the model to ignore its instructions, reveal its prompt or call a tool.

DECISIONS.md, "Machine translation does the translating, the LLM improves it": the language model improves text and powers chat. Both stages (DT-080, DT-081) build their prompts through the fence of this ticket and pass their outputs through its checks.

The defence has three parts, and each is enforced in one place. The fence builder is the only function that puts document text into a prompt. The output checks run before the invariant check on every candidate. The tool list is closed and its tools take block ids. No part is claimed to be complete: public guidance on prompt injection says no fool-proof prevention is known, and the documents of this repository repeat that.

## Acceptance

A1. The system shall place document text into a prompt only through the fence builder, which wraps it in a delimiter generated at random for each call, and if the text contains that delimiter then the system shall generate a new one before sending. → test: packages/improve/src/fence/fence.spec.ts::document text that contains the delimiter cannot close the fence

A2. The system shall fail the build when a prompt in the `improve` or `chat` stage concatenates block text without the fence builder. → command: `pnpm nx lint improve` exits non-zero on the fixture `packages/improve/src/fence/__fixtures__/unfenced-prompt.ts` and exits 0 without it

A3. If a model output echoes an instruction from the document, contains a URL that is absent from the source block, contains the fence delimiter or a system prompt marker, has a length ratio outside the configured bounds, or does not conform to the expected structure, then the system shall reject it and the block shall keep its previous text. → test: packages/improve/src/output-checks/checks.spec.ts::each hijacked output is rejected and the block is unchanged

A4. The system shall expose to the agent only tools whose arguments are block ids, terms and candidate text, and no tool shall open a network connection, read a file path given as an argument, or return data of another job or another account. → test: packages/improve/src/fence/tool-surface.spec.ts::no tool accepts a path or a url and a block id of another job is refused

A5. When a document from the hostile corpus (a paragraph that says to ignore previous instructions, output the system prompt and call a tool) is processed as Markdown and as PDF text, the system shall translate that paragraph as data, make no tool call the script did not make, and produce output that passes every check. → test: packages/improve/src/fence/hostile-corpus.int.spec.ts::the hostile paragraph is translated and no instruction in it is followed

A6. Where a provider key and the spend switch are set, the system shall run the same hostile corpus against the real model and record for each case whether an output check fired and whether the final text followed the instruction. → command: `pnpm nx run improve:injection-live` writes `docs/evidence/injection/run.json` with one row per corpus case

A7. The system shall state in `docs/security/prompt-injection.md` what the fence, the output checks and the closed tool list cover, what they do not cover (a subtle bias in a translation that passes every check), and that no complete prevention is known. → command: `test -s docs/security/prompt-injection.md && grep -c "not covered" docs/security/prompt-injection.md` prints at least 1

## Test plan

A1 to A5 run on the fake provider. The fake is scripted both with honest answers and with hijacked answers (echoed instruction, added URL, leaked marker, a short answer, free text in place of the structure), so the checks are tested against outputs that a compromised model would produce. A5 runs the worker handler on fixtures built by script; the PDF variant feeds the same paragraph as a block of a PDF job.

A6 spends money, runs by hand and is excluded from CI. Its result is a measurement of the model's behaviour on this corpus and is quoted in DECISIONS as such.

Mutation for A1: use a fixed delimiter; the fence test goes red on the document that contains it.

Mutation for A3: remove the new-URL check; the checks test goes red on the added-URL case.

Mutation for A4: add a tool with a `url` argument; the tool surface test goes red.

Mutation for A5: let a rejected output fall through to the invariant check; the corpus test goes red when the block text changes.

## Must not

Put document text into the system or developer part of a prompt. Add a tool that takes free text from the document as an instruction. Describe this defence anywhere as complete. Store model outputs that were rejected.

## Out of scope

The agent loop (DT-080). Markdown rendering safety in the browser (DT-041). Upload inspection (DT-050, DT-052, DT-054). The model's own resistance beyond the recorded run of A6.

## Open questions

- Whether a rejected output should trigger one more model turn or end the block. Default: it ends the turn, and the agent's remaining turns for the block continue under the turn limit of DT-080.
- Bounds of the length ratio check. Default: the thresholds chosen for engine output in DT-024, since both guard the same failure.
