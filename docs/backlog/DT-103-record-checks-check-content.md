---
id: DT-103
title: Make the decision-record checks compare content, and the history gate scan every ref whatever the git config
status: proposed
priority: P1
size: M
risk: high
epic: EP-09
depends_on: [DT-002]
owns: [tools/adr/entry-gate.mjs, tools/adr/check.mjs, tools/adr/check-rules.mjs, tools/adr/*.spec.mjs, docs/decisions/DT-103.md, docs/prompts/DT-103.md]
must_not_touch: [docs/adr/**]
---
## Goal

The commands the acceptance items of the record tickets rely on fail when the content they name is wrong, and the pre-publication gate sees every line ever committed on any ref.

## Context

Found in the review of pull request #4 (DT-002).

- `tools/adr/entry-gate.mjs --history` with no `--ref` scans HEAD only, while DT-002 and DT-099 A5 define it as every added line of `git log -p --all`. A name committed on another branch or kept in a stash passes with exit 0; `gate-scope.spec.mjs` asserts that as intended.
- The same command leaves to the caller's git config which diffs are shown: with `log.showRoot=false` the root commit is skipped, with `log.diffMerges=off` lines added in a merge resolution are skipped. The specs inherit the developer's global config and would not notice.
- `tools/adr/check.mjs --compare-output` puts every number of the cited lines into a set and checks membership only. Record 0004 edited so that row R5 reads `0 pass, 14 red; red`, a `yes` reads `no` and 9.5 s reads 10.5 s still prints "no difference".
- `check.mjs --require` checks only that a heading exists and has a body. A `### Guarantee` section reduced to `TBD` passes, so the A5 and A8 commands of the record tickets check none of the content they name.
- `tools/adr/check-rules.mjs` exempts any prose sentence that mentions a `Qn` from the wording rule meant for one-question table rows. "In practice the options are equivalent, as Q1 shows." passes; a heading such as `### Q3 notes` exempts the next sentence too.

## Acceptance

A1. `entry-gate.mjs --history` with no `--ref` scans branches, tags, the stash and notes, and finds a denied term committed only on a branch other than HEAD. → test: `tools/adr/gate-scope.spec.mjs::history covers every ref`
A2. The history scan finds a denied term in the root commit and one added in a merge resolution, with `log.showRoot=false` and `log.diffMerges=off` set in the config it runs under. → test: `tools/adr/gate-scope.spec.mjs::history ignores the caller's git config`
A3. `--compare-output` reports a difference when a quoted snippet differs from its cited line as text, and when a quoted time differs by more than the record's stated tolerance. → test: `tools/adr/check.spec.mjs::compare output matches text and tolerance`
A4. `--require <key>` fails when the heading is present and the content that key names is missing. → test: `tools/adr/check.spec.mjs::require checks content not headings`
A5. The wording exemption applies to table rows scoped to one question only; the same sentence fails with or without a `Qn` in it, and a heading ends the sentence before it. → test: `tools/adr/check-rules.spec.mjs::question exemption is for table rows`

## Test plan

Every acceptance item is pinned by a fixture that keeps the shape and breaks the content. Mutation per item: restore HEAD-only scanning (A1), drop `--root --diff-merges=separate` (A2), restore number-set membership (A3), restore heading-only `--require` (A4), restore the prose exemption (A5); each makes its test fail. The specs run with `GIT_CONFIG_GLOBAL=/dev/null`.

## Must not

- Must not print a denied term itself in any output.
- Must not weaken a record to make a check pass: a record that now fails is fixed by DT-104.
