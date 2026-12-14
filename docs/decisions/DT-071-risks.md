section: Risks that remain
replaces: Risks that remain

The translation engine is a third-party project pinned by digest. Its model checksums were recorded from the first download, so they show that the files did not change since, not that they are the files the model authors published, and the engine reports no model version, so a changed model file under the same digest would not change the memo key. The engine returned a nonsense answer on 8 of 572 lines in the probe; the check catches such an answer when the source holds numbers, addresses or placeholders, and a plain sentence answered with garbage passes.
- The acceptance check has known holes: a spurious word between kept digits and a word added next to a kept number pass, and a unit symbol outside the list, or a bare `K`, is not checked. The length ratio bounds (0.6 and 1.6) are working values that no quality run has tested.
- A block that fails the check keeps its source text in the downloaded file. The job still succeeds. The status carries the count of such blocks and a low-confidence flag, and the blocks and their reasons are only in a job event, not in the API.
- The Markdown reader is a hand-written subset of CommonMark and has not been run against the CommonMark examples. Exotic nesting of quotes and lists may be classified differently, and the writer is what keeps the output safe: it refuses a translation that changes a code span, a link target or another protected span, and it never offers code, HTML, front matter or definitions for translation.
- A file is read and parsed inside the API process under a size cap, a nesting cap and a time cap. There is no quarantine, no sandbox and no malware scan (cut, see "Scope of this delivery"), and no inspection of the file beyond the type, size and format-reader checks. A parser flaw that the caps do not catch runs in the API process.
- No edge limits sit in front of the API beyond the upload ceiling and the plan limits.
- A process killed between writing the upload and committing the job leaves a file with no row and no owner. Nothing removes it; only temporary files are cleaned at start.
- Files live on one host with no replication, no backup and no measured power-cut behaviour; losing the host loses them.
- A second identical job can reuse a rejected unit answer from the memo before the first job removes it. The second job rejects the block the same way, so the output is not wrong, and it may cost one more engine call.
- Only English, Ukrainian and German are installed in the engine. A request without a source language is refused.
- Every duration is an assumption until a run measures it, and no load run exists, so the behaviour under many concurrent jobs is not known.
- There is no continuous integration: a regression is caught only when someone runs the checks.
- The golden set has seven documents and references written by an AI executor, not read by a fluent human reader, so the quality number is a smoke figure.
