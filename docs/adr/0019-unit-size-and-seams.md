---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---

# 0019 Unit size and seams: split by structure with a word-safe fallback, hard maximum of 150 characters

## Context and problem statement

A document-translation product sends text to a self-hosted machine translation engine (LibreTranslate). Each unit is one request and the request carries no neighbouring text. The question of this record is how a long document is split into units and how it is kept coherent across the seams between units.

Every number in this record comes from the probe `tools/probes/unit-size/run.sh`, whose committed default-seed outputs are `tools/probes/unit-size/output/report.txt` and `tools/probes/unit-size/samples/run.json`, described in `docs/research/unit-size/README.md`. The seed-specific outputs are `tools/probes/unit-size/output/report-seed-1.txt`, `report-seed-2.txt` and `report-seed-3.txt`. The engine image digest was sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2 and the runs were made on 2026-12-11. Repeated runs of the default seed gave the same counts and ratios; other seeds give other texts and other edges. The run used four seeds, 20261211 (the committed default), 1, 2 and 3, one generated text per language per seed, and four pairs: en to uk, uk to en, en to de, de to en. All runs used the same sweep, unit sizes and 5000-character total.

### Unit maximum

Hard maximum of a unit: 150 characters.

Derivation: the sweep sent one request per input of unpunctuated generated text, with lengths 100 to 1000 in steps of 100, then 1500, 2000, 3000, 4000 and 5000. A row passes when no digit group is missing or added and the length ratio is within 0.8 to 1.25 times the ratio of the shortest row of the pair. The largest passing length is the sweep length before the first failing row, and a later, longer row can pass again. The lowest edge per pair over the four seeds is 400 for en to uk, 200 for uk to en, 400 for en to de and 900 for de to en. The lowest edge of all is 200 (uk to en, seed 3), and the probe supports nothing above 200 for the worst pair on the seeds run. The value of 150 leaves a quarter of margin below it. One value applies to all pairs because the worst pair sets it.

Measured versus margin: the edges are measured, but the sweep step is 100, so an edge is known to within 100 characters. The value 150 is a margin, not a measurement: it is one quarter under the lowest edge of 200. Four seeds is a small sample, and another seed can move the lowest edge again; the first seed set had 400 as lowest, and the second pair of seeds moved it to 300 and 200. The digits are intact around the 200 edge, with 0 of 1 lost at 300 and 0 of 2 at 400, and the 200 row fails on the ratio rule alone: the ratio of the shortest row of the pair is 1.134 there against 0.8 to 0.9 in the later rows. Counting digit loss and added digits alone, the lowest edge is 300 (uk to en, seed 1). The edge of one pair moves by a factor of 2 to 2.5 between seeds, and the observed ranges are en to de 400 to 1000, uk to en 200 to 400, en to uk 400 to 700 and de to en 900 to 1000. A pair-specific value is possible, and a quarter under the lowest edges per pair would be 300, 150, 300 and 675 in the pair order above, but it is not decided here because four seeds and four pairs are a small sample and the edges move between seeds.

### Ratio thresholds

Length ratio floor: 0.8.

Length ratio ceiling: 1.25.

Both thresholds are fractions of the pair's reference ratio, the output-to-input length ratio of the shortest sweep row of that pair (100 characters), and not absolute ratios. An output is refused when its ratio is below 0.8 times the reference of its pair or above 1.25 times it. The reference differs by pair and by seed (en to uk 1.170, 0.837, 1.000, 0.897; uk to en 0.825, 0.990, 0.929, 1.134; en to de 1.130, 1.031, 1.050, 1.206; de to en 0.773, 0.929, 0.990, 0.820 for seeds 20261211, 1, 2, 3), so no single absolute ratio can serve every pair: passing de to en rows reach down to 0.787 while passing en to de rows are all 1.03 or higher.

Derivation: the four seeds give 352 rows with a verdict, 240 sweep rows and 112 unit rows (169 passing, 183 failing). Of the 183 failing rows, 176 are refused by the digits check (a digit group lost or added). The other 7 have intact digits and fail on the ratio alone: four below the floor (0.757, 0.780, 0.783 and 0.796 of the reference) and three above the ceiling (1.289, 1.331 and 1.398 of the reference). No passing row is refused: the passing rows lie between 0.838 and 1.242 of the reference. So a floor of 0.8 and a ceiling of 1.25 refuse all 7 rows the digits check does not catch and refuse none of the 169 passing rows.

Measured versus margin: the fractions are the probe's own verdict rule, so they separate these rows by construction, and what is measured is that the gap exists on four seeds: the nearest failing row is 0.796 against 0.8 (a gap of 0.004) and the nearest passing row is 0.838 (a gap of 0.038); on the ceiling side the nearest passing row is 1.242 against 1.25 and the nearest failing row is 1.289. The gap on the floor side is thin. The reference row is noisy (uk to en 0.825 to 1.134 across seeds), so DT-058 must establish the reference of a pair in a way that is not one short row, and that method is not measured here. An absolute floor of 0.6 and an absolute ceiling of 1.6, the values this record had before the seeds were compared, refuse none of the 7 rows. The ratio checks do not detect digit errors, and failing rows are not all fragments: en to uk at 800 characters has ratio 0.917 with 1 of 11 digit groups lost in the default seed, en to de at 1500 has 0.826 with 8 of 20 lost, and uk to en at 500 has 0.998 with 2 of 6 lost. The numbers-and-identifiers check stays the main guard.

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

Chosen option: Option 2, split by structure with a sentence-safe fallback and then a word-safe fallback, because it keeps whole the structure the engine can keep and holds every unit below the lowest measured edge of 200 characters.

A block longer than the hard maximum of 150 characters is cut at sentence ends, and a sentence longer than the maximum is cut at a word boundary. The numbers-and-identifiers check of ticket DT-058 stays the main guard on every unit, because a unit limit reduces the loss of digit groups and does not replace a check on the output.

### Consequences

- Good, a block that fits in 150 characters is sent whole, so a heading, list item or table cell is never cut and its markup stays with it.
- Good, every unit is below the lowest measured edge (200 characters, uk to en, seed 3), so units stay below the worst observed sweep edge.
- Good, units map back to document blocks and to caption segments, so the output can be placed without searching for seams.
- Bad, the engine still makes isolated digit errors at any unit size, so the numbers-and-identifiers check of ticket DT-058 cannot be dropped.
- Bad, a hard maximum of 150 characters means more units and more seams than 300 would, pronoun and tense agreement across units is not handled, and one value is set by the worst pair even though en to de and de to en pass far above it.

### Measured rows for the choice

- Q1 whole text as one request: the lowest edges per pair over four seeds are 400 (en to uk), 200 (uk to en), 400 (en to de) and 900 (de to en) characters, so a limit of 150 sits below every edge and below the lowest edge of 200.
- Q2 ratio at 2000 characters and above: every row is below 0.6 in the default seed and 61 of 64 rows are below 0.6 over four seeds; en to uk returns about 100 characters at 2000 and above. The three exceptions are en to de at 2000 in seeds 1, 2 and 3, so most long requests return fragments but the ratio level alone does not identify every failure.
- Q3 units of 150 characters cut at word boundaries: digit groups lost of the total, with added groups in brackets, in seed order 20261211, 1, 2, 3 are en to uk 0 of 69 (6 added), 0 of 43, 0 of 32 (1 added), 0 of 47 (2 added); uk to en 5 of 70 (6 added), 2 of 43 (2 added), 1 of 34 (1 added), 5 of 48 (5 added); en to de 1 of 69, 0 of 43, 0 of 32, 1 of 47; de to en 0 of 65, 0 of 41, 0 of 30, 0 of 43. Unit ratios at 150 characters in the default seed are 0.892 to 1.097. The probe cut at word boundaries only; a structure-first splitter is built in ticket DT-023.

### Measured rows against the choice

- Q3 units of 150 characters: the loss is not zero for uk to en in any seed or for en to de in seeds 20261211 and 3, so a unit limit does not replace a check on the output.
- Q4 units of 100 versus 700 characters: uk to en lost 7 of 70 digit groups at 100 and 34 of 70 at 700, so the engine makes isolated digit errors at any size and larger units make them more often.
- Q3 added digit groups: rows fail with no digit lost because the engine added digit groups that are not in the source, including en to uk at 150 and 500 characters in the default seed and rows in every seed.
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
- Good, the length of a unit is bounded by 150 characters, below every measured edge.
- Good, every block has a fallback (sentence end first, word boundary last), so no block is left unsplit.
- Bad, it needs more code than a size cut; the splitter is ticket DT-023.
- Bad, short units mean more seams where pronoun and tense agreement are not handled, and one value for all pairs is set by uk to en.

### Option 3: whole document in one request

- Good, there is one request and no seam at all.
- Bad, the failure is measured: en to uk returns about 100 characters at 2000 characters and above, and in the default seed the other pairs fail at 500 (uk to en) and at 1500 (en to de, de to en).
- Bad, a failed row can have a ratio inside or above the passing range and can fail on digit loss or added digits, so ratio alone does not describe the failure.
- Rejected because: every pair fails within the sweep, and the lowest edge over four seeds is 200 characters.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 sweep edge per pair, default seed | whole text as one request, lengths 100 to 5000 | largest passing length by pair (en to uk, uk to en, en to de, de to en): 700, 400, 1000, 1000 | unit-size/report.txt:largest passing length |
| Q1 sweep edge per pair, first seed | whole text as one request, lengths 100 to 5000 | largest passing length by pair (en to uk, uk to en, en to de, de to en): 500, 300, 400, 1000 | unit-size/report-seed-1.txt:largest passing length |
| Q1 sweep edge per pair, second seed | whole text as one request, lengths 100 to 5000 | largest passing length by pair (en to uk, uk to en, en to de, de to en): 400, 400, 1000, 900 | unit-size/report-seed-2.txt:largest passing length |
| Q1 sweep edge per pair, third seed | whole text as one request, lengths 100 to 5000 | largest passing length by pair (en to uk, uk to en, en to de, de to en): 400, 200, 900, 1000 | unit-size/report-seed-3.txt:largest passing length |
| Q1 first failing length per pair, default seed | whole text as one request, lengths 100 to 5000 | first failing length by pair (en to uk, uk to en, en to de, de to en): 800, 500, 1500, 1500 | unit-size/report.txt:13; unit-size/report.txt:25; unit-size/report.txt:46; unit-size/report.txt:61 |
| Q1 a later, longer row can pass again | whole text as one request, lengths 100 to 5000 | en to de in the first seed fails at 500 to 700 and passes at 800 to 1000 | unit-size/report-seed-1.txt:40-45 |
| Q2 length ratio at 2000 characters and above, highest in the default seed | whole text as one request | in the default seed every row is below 0.6 (highest 0.568, en to de at 2000) | unit-size/report.txt:47; unit-size/ratio-summary.txt:3-4 |
| Q2 length ratio at 2000 characters and above, en to uk in the default seed | whole text as one request | en to uk returns about a hundred characters (73 to 109), ratio 0.037 at 2000 and 0.022 at 5000 | unit-size/report.txt:17-20 |
| Q2 length ratio at 5000 characters, the other three pairs in the default seed | whole text as one request | ratios at 5000 are uk to en 0.086, en to de 0.257, de to en 0.208 | unit-size/report.txt:35; unit-size/report.txt:50; unit-size/report.txt:65 |
| Q2 rows below the ceiling over four seeds | whole text as one request | over four seeds 61 of 64 rows of 2000 characters and more are below 0.6 | unit-size/ratio-summary.txt:2-3 |
| Q2 rows not below the ceiling | whole text as one request | en to de at 2000 is not below 0.6 at 0.621, 0.618 and 0.634 in the first, second and third seed | unit-size/ratio-summary.txt:4 |
| Q3 digit groups lost per pair, default seed | units of 150 characters cut at word boundaries | with added groups in brackets: en to uk 0 of 69 (6 added); uk to en 5 of 70 (6 added); en to de 1 of 69; de to en 0 of 65 | unit-size/report.txt:70; unit-size/report.txt:77; unit-size/report.txt:84; unit-size/report.txt:91 |
| Q3 digit groups lost per pair, first seed | units of 150 characters cut at word boundaries | with added groups in brackets: en to uk 0 of 43; uk to en 2 of 43 (2 added); en to de 0 of 43; de to en 0 of 41 | unit-size/report-seed-1.txt:70; unit-size/report-seed-1.txt:77; unit-size/report-seed-1.txt:84; unit-size/report-seed-1.txt:91 |
| Q3 digit groups lost per pair, second seed | units of 150 characters cut at word boundaries | with added groups in brackets: en to uk 0 of 32 (1 added); uk to en 1 of 34 (1 added); en to de 0 of 32; de to en 0 of 30 | unit-size/report-seed-2.txt:70; unit-size/report-seed-2.txt:77; unit-size/report-seed-2.txt:84; unit-size/report-seed-2.txt:91 |
| Q3 digit groups lost per pair, third seed | units of 150 characters cut at word boundaries | with added groups in brackets: en to uk 0 of 47 (2 added); uk to en 5 of 48 (5 added); en to de 1 of 47; de to en 0 of 43 | unit-size/report-seed-3.txt:70; unit-size/report-seed-3.txt:77; unit-size/report-seed-3.txt:84; unit-size/report-seed-3.txt:91 |
| Q4 units of 100 versus 700 characters, uk to en | same 5000-character text cut at word boundaries | uk to en 7 of 70 and 34 of 70 | unit-size/report.txt:76; unit-size/report.txt:82 |
| Q4 units of 100 versus 700 characters, en to uk | same 5000-character text cut at word boundaries | en to uk 0 and 4 of 69 | unit-size/report.txt:69; unit-size/report.txt:75 |
| Q4 units of 100 versus 700 characters, en to de | same 5000-character text cut at word boundaries | en to de 0 and 1 of 69 | unit-size/report.txt:83; unit-size/report.txt:89 |
| Q4 units of 100 versus 700 characters, de to en | same 5000-character text cut at word boundaries | de to en 0 of 65 at both | unit-size/report.txt:90; unit-size/report.txt:96 |
| Q5 punctuation rate, first caption track | count of marks per 100 words | 15.7 marks per 100 words (827 words, 130 marks, 90 sentence ends) | unit-size/punctuation-rate.txt:1-2 |
| Q5 punctuation rate, second caption track | count of marks per 100 words | 0.1 marks per 100 words (3337 words, 3 marks); a sample of two tracks | unit-size/punctuation-rate.txt:1; unit-size/punctuation-rate.txt:3 |

## Not tested

- Four seeds, one generated text per language per seed.
- A bank of fifteen clauses per language, so the text is more repetitive than speech.
- Other language pairs than en to uk, uk to en, en to de and de to en.
- Real documents.
- A structure-first splitter, which ticket DT-023 builds.
- Pronoun and tense agreement across units.
- Pairs with other engines.
- Engine versions other than the pinned digest.
- The verdict rule takes the ratio of the shortest row as the reference, and one noisy reference row moved an edge in one seed.

## Known differences not measured

- D1: the effect of unit size on real documents with punctuation is not measured; the probe text is unpunctuated generated text.
- D2: whether a pair-specific maximum pays is not measured; the run covers four seeds and four pairs, one value comes from the worst pair, and the edge of one pair moves by a factor of 2 to 2.5 between seeds.
- D3: pronoun and tense agreement across units is not measured and not handled.

## Reproduce

Run `tools/probes/unit-size/run.sh`. Run another seed with, for example, `tools/probes/unit-size/run.sh --seed 3`. The default report is `tools/probes/unit-size/output/report.txt`, and the output of seeds 1 to 3 is in `tools/probes/unit-size/output/` as `report-seed-1.txt`, `report-seed-2.txt` and `report-seed-3.txt`. The samples with translated text are under `tools/probes/unit-size/samples/`; the committed result `tools/probes/unit-size/samples/run.json` names its seed, pairs, sweep lengths, unit sizes and total. The punctuation rates of caption tracks come from `node tools/probes/unit-size/punctuation-rate.mjs <directory>`.

## Links

- ../research/unit-size/README.md
- ../../DECISIONS.md
- Ticket DT-012: this record
- Ticket DT-023: the splitter
- Ticket DT-058: the numbers-and-identifiers check
- Ticket DT-080: the document-level term sheet in the improvement stage
- Ticket DT-096: the glossary
