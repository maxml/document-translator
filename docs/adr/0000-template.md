---
status: proposed | accepted | rejected | deprecated | superseded
deciders: <names>
date: YYYY-MM-DD
confidence: high | medium | low
---
# NNNN Short title

## Context and problem statement
<text>

## Decision drivers
- <driver>

## Considered options
- <option>

## Decision outcome
Chosen option: <option>, because <reason>.

### Consequences
- Good, <text>
- Bad, <text>

### Measured rows for the choice
- <question id> <option>: <measured result>

### Measured rows against the choice
- <question id> <option>: <measured result>

### Exposure to differences not measured
- D1: exposed (yes | no); ticket: DT-<number>

## Pros and cons of the options
### <option>
- Good, <text>
- Bad, <text>

### <rejected option>
- Rejected because: <reason>

## Questions asked and results
| Question | Option | Result | Output |
| --- | --- | --- | --- |
| <question> | <option> | <result> | <output file and the line it comes from> |

## Not tested
- <what the runs did not measure>

## Known differences not measured
- D1: <a difference between the options that no run measured>

## Reproduce
Run `tools/probes/<probe name>/run.sh`. The committed output of the quoted run is under `tools/probes/<probe name>/output/`. Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it, as `file:locator` references separated by semicolons. The file is under `tools/probes/<probe name>/output/`, written with the probe name in front (`<probe name>/file`) when the record names more than one probe. The locator is a line range (`12` or `12-15`) or a text that selects every line containing it, at least three characters long. A row cites at most 12 lines, so one fact per row. Every number of the Result cell must be on a cited line: `check.mjs --compare-output` reports a number that is not, also when the same value occurs elsewhere in the output. A version quoted in this record follows the name of its package or product, written with a capital letter or in a code span, and carries the date it was read: `registry read YYYY-MM-DD`.

## Links
- <link>
