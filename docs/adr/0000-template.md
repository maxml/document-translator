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
| Question | Option | Result |
| --- | --- | --- |
| <question> | <option> | <result> |

## Not tested
- <what the runs did not measure>

## Known differences not measured
- D1: <a difference between the options that no run measured>

## Reproduce
Run `tools/probes/<probe name>/run.sh`. The committed output of the quoted run is under `tools/probes/<probe name>/output/`. A version quoted in this record follows the name of its package or product, written with a capital letter or in a code span, and carries the date it was read: `registry read YYYY-MM-DD`.

## Links
- <link>
