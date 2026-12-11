---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---

# 0019 Unit size and seams: split by structure with a word-safe fallback, hard maximum of 300 characters

## Context and problem statement

A document-translation product sends text to a self-hosted machine translation engine (LibreTranslate). Each unit is one request and the request carries no neighbouring text. The question of this record is how a long document is split into units and how it is kept coherent across the seams between units.

Every number in this record comes from the probe `tools/probes/unit-size/run.sh`, whose committed output is `tools/probes/unit-size/output/report.txt`, described in `docs/research/unit-size/README.md`. The engine image digest was sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2 and the runs were made on 2026-12-11. Three full runs gave the same counts and ratios. The run used one seed, one generated text per language, and four pairs: en to uk, uk to en, en to de, de to en.

### Unit maximum

Hard maximum of a unit: 300 characters.

Derivation: the sweep sent one request per input of unpunctuated generated text, with lengths 100 to 1000 in steps of 100, then 1500, 2000, 3000, 4000 and 5000. A row passes when no digit group is missing or added and the length ratio is within 0.8 to 1.25 times the ratio of the shortest row of the pair. The largest passing length is 700 for en to uk, 400 for uk to en, 1000 for en to de and 1000 for de to en. The lowest edge in the run is 400 (uk to en). The value of 300 leaves a quarter of margin below it, and the probe supports nothing above 400 for the worst pair. One value applies to all pairs because the worst pair sets it.

Measured versus margin: the four edges are measured. The step from the lowest edge of 400 down to 300 is a margin of a quarter, not a measurement. The pair uk to en breaks at 400 against 700 to 1000 for the others, a factor of 1.75 to 2.5. A pair-specific value for the others is possible later and is not decided here, because the run covers four pairs only.

### Ratio thresholds

Length ratio floor: 0.6.

Length ratio ceiling: 1.6.

Derivation of the floor: every row of 2000 characters or more has a ratio below 0.6 (the highest is 0.568, en to de at 2000), and no passing row is below 0.77 (de to en passes with ratios of 0.77 to 0.89). The floor therefore flags a unit that came back far too short, with 0.17 of room between it and the lowest passing ratio.

Measured versus margin: the floor is derived from measured rows. The ceiling is a margin. It is not measured and not derived: no row has a ratio above 1.17, passing or failing, so 1.6 sits well above anything observed and only guards against a unit that comes back far too long. The ratio checks do not detect digit errors: uk to en at 500 characters has ratio 0.998 with digits changed, and in 500 to 1000 characters the ratios are 0.68 to 1.09 while digits are already lost. The numbers-and-identifiers check stays the main guard.

### No overlap

Overlap between units is rejected for translation. The engine translates every character it receives, so text sent twice comes back twice and the overlap appears twice in the output. The duplicate would have to be found and cut out afterwards, at a seam where the two translations of the same words differ. The advice to overlap chunks carries over from retrieval only in part: boundaries that follow structure and sentences carry over, overlap does not.

### Unpunctuated boundary

In a transcript without punctuation the boundary is chosen at a word boundary, that is at a space, and never inside a number. The probe writes the Ukrainian thousands separator as a non-breaking space so that a cut at a space cannot split a number. The timing is kept per caption segment, so each unit maps back to its caption segments. The measured punctuation rate of two English caption tracks from earlier research (not committed) differs a lot: one has 827 words with 130 marks, 90 of them sentence ends, which is 15.7 marks per 100 words; the other has 3337 words with 3 marks, which is 0.1 marks per 100 words (the auto-generated kind, where a cut that waits for punctuation would find nothing for thousands of characters). The sample is two tracks, and the rate of auto captions in general is not established.

### Seams handled

Terminology drift is carried by the document-level term sheet in the improvement stage (ticket DT-080) and by the glossary (ticket DT-096). Names are handled by the improvement stage. Numbers and identifiers are handled by the check of ticket DT-058. The splitter itself is ticket DT-023.

### Seams not handled

Pronoun agreement and tense agreement across units are not handled. Each unit is translated without its neighbours and no stage in the design looks at them. This is the declared limit of the design.

## Decision drivers

- Units must stay below the length at which the engine loses digit groups or returns a fragment.
- Cuts should follow structure (heading, paragraph, list item, table cell, caption segment) so that markup and numbers are not split.
- A block with no safe structural cut must still be split, at a sentence end first and at a word boundary last.
- Each unit must map back to its place in the document, and caption units back to their caption segments with timing.
- Seams between units need a declared owner or a declared limit.
- The value must come from measured rows, and a margin must be called a margin.

## Considered options

- Option 1: split by size alone, cutting every N characters at a word boundary and ignoring structure.
- Option 2: split by structure (heading, paragraph, list item, table cell, caption segment) with a sentence-safe fallback and then a word-safe fallback for a block longer than the hard maximum. Chosen.
- Option 3: send the whole document as one request.

## Decision outcome

Chosen option: Option 2, split by structure with a sentence-safe fallback and then a word-safe fallback, because it keeps whole the structure the engine can keep and holds every unit below the lowest measured edge of 400 characters.

A block longer than the hard maximum of 300 characters is cut at sentence ends, and a sentence longer than the maximum is cut at a word boundary. The numbers-and-identifiers check of ticket DT-058 stays the main guard on every unit, because a unit limit reduces the loss of digit groups and does not replace a check on the output.

### Consequences

- Good, a block that fits in 300 characters is sent whole, so a heading, list item or table cell is never cut and its markup stays with it.
- Good, every unit is below the lowest measured edge (400 characters, uk to en), so no unit is in the range where the engine returns a fragment.
- Good, units map back to document blocks and to caption segments, so the output can be placed without searching for seams.
- Bad, the engine still makes isolated digit errors at any unit size, so the numbers-and-identifiers check of ticket DT-058 cannot be dropped.
- Bad, pronoun and tense agreement across units is not handled, and one value of 300 characters is set by the worst pair, so en to de and de to en, which pass up to 1000, get smaller units than they need.

### Measured rows for the choice

- Q1 whole text as one request: the edges are 700 (en to uk), 400 (uk to en), 1000 (en to de) and 1000 (de to en) characters, so a limit of 300 sits below every edge.
- Q2 ratio at 2000 characters and above: every row is below 0.6 and en to uk returns about 100 characters whatever the input length, so a long request returns a fragment.
- Q3 units of 300 characters cut at word boundaries: digit groups lost were 0 of 69 (en to uk), 3 of 70 (uk to en), 2 of 69 (en to de) and 0 of 65 (de to en), with unit ratios between 0.876 and 1.127. The probe cut at word boundaries only; a structure-first splitter is built in ticket DT-023.

### Measured rows against the choice

- Q3 units of 300 characters: the loss is not zero for uk to en (3 of 70) and en to de (2 of 69), so a unit limit does not replace a check on the output.
- Q4 units of 100 versus 700 characters: uk to en lost 7 of 70 digit groups at 100 and 34 of 70 at 700, so the engine makes isolated digit errors at any size and larger units make them more often.
- Q3 added digit groups: two unit rows fail with no digit lost, en to uk at 150 and at 500, because the engine added digit groups that are not in the source (a repetition at small scale).
- Q5 punctuation rate of two caption tracks: 15.7 marks per 100 words in one track and 0.1 in the other, so a sentence-safe cut finds nothing in the second kind and only the word-safe fallback applies there; the sample is two.
- Strict numbers check: it fails every unit row and many sweep rows because of separator changes, which is an engine defect for ticket DT-058 to catch and not a size effect, so it does not decide the verdict.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-058
- D2: exposed (yes); ticket: DT-023
- D3: exposed (yes); ticket: DT-012

## Pros and cons of the options

### Option 1: split by size alone

- Good, it is the simplest splitter to build.
- Good, the length of every unit is bounded exactly.
- Bad, it cuts in the middle of a table cell or a heading.
- Bad, numbers and markup can be split.
- Rejected because: it ignores structure the engine could keep.

### Option 2: split by structure with sentence-safe and word-safe fallbacks

- Good, headings, list items, table cells and caption segments stay whole.
- Good, the length of a unit is bounded by 300 characters, below every measured edge.
- Good, every block has a fallback (sentence end first, word boundary last), so no block is left unsplit.
- Bad, it needs more code than a size cut; the splitter is ticket DT-023.
- Bad, short units mean more seams where pronoun and tense agreement are not handled, and one value for all pairs is set by uk to en.

### Option 3: whole document in one request

- Good, there is one request and no seam at all.
- Bad, the failure is measured: en to uk returns about 100 characters at 2000 characters and above, and the other pairs fail at 500 (uk to en) and at 1500 (en to de, de to en).
- Bad, a failed row is a fragment with a ratio far below 0.6, not a slightly worse translation.
- Rejected because: the run shows it fails past 400 to 1000 characters.

## Questions asked and results

| Question | Option | Result |
| --- | --- | --- |
| Q1 sweep edge per pair | whole text as one request, lengths 100 to 5000 | largest passing length: en to uk 700, uk to en 400, en to de 1000, de to en 1000; first failing: 800, 500, 1500, 1500 |
| Q2 length ratio at 2000 characters and above | whole text as one request | every row below 0.6 (highest 0.568, en to de at 2000); en to uk returns about 100 characters (ratio 0.037 at 2000, 0.022 at 5000); ratio at 5000: uk to en 0.086, en to de 0.257, de to en 0.208 |
| Q3 digit groups lost per pair | units of 300 characters cut at word boundaries | en to uk 0 of 69, uk to en 3 of 70, en to de 2 of 69, de to en 0 of 65 |
| Q4 units of 100 versus 700 characters | same 5000-character text cut at word boundaries | uk to en 7 of 70 and 34 of 70; en to uk 0 and 4 of 69; en to de 0 and 1 of 69; de to en 0 of 65 at both |
| Q5 punctuation rate of two caption tracks | count of marks per 100 words | 15.7 marks per 100 words (827 words, 130 marks, 90 sentence ends) and 0.1 (3337 words, 3 marks); a sample of two |

## Not tested

- One seed and one generated text per language.
- A bank of fifteen clauses per language, so the text is more repetitive than speech.
- Other language pairs than en to uk, uk to en, en to de and de to en.
- Real documents.
- A structure-first splitter, which ticket DT-023 builds.
- Pronoun and tense agreement across units.
- Pairs with other engines.
- Engine versions other than the pinned digest.

## Known differences not measured

- D1: the effect of unit size on real documents with punctuation is not measured; the probe text is unpunctuated generated text.
- D2: whether a pair-specific maximum pays is not measured; the run covers four pairs and one value comes from the worst pair.
- D3: pronoun and tense agreement across units is not measured and not handled.

## Reproduce

Run tools/probes/unit-size/run.sh. The committed output is under `tools/probes/unit-size/output/`, the samples with translated text are under `tools/probes/unit-size/samples/`, and the punctuation rates of caption tracks come from `node tools/probes/unit-size/punctuation-rate.mjs <directory>`.

## Links

- ../research/unit-size/README.md
- ../../DECISIONS.md
- Ticket DT-012: this record
- Ticket DT-023: the splitter
- Ticket DT-058: the numbers-and-identifiers check
- Ticket DT-080: the document-level term sheet in the improvement stage
- Ticket DT-096: the glossary
