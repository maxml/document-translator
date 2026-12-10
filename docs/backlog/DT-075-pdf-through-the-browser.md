---
id: DT-075
title: Upload a PDF through the browser and download the translated PDF
status: proposed
priority: P0
size: S
risk: low
epic: EP-03
depends_on: [DT-039, DT-041]
owns: [apps/web/e2e/pdf/**, docs/decisions/DT-075.md, docs/prompts/DT-075.md]
must_not_touch: [apps/api/**, apps/worker/**, packages/**]
---
## Goal

The brief's own step works in a browser: a person signs in, uploads a PDF, watches the progress and downloads a translated PDF.

## Context

The brief's minimum product is "a web interface that accepts PDF uploads" and its test procedure says "Upload a PDF, get a translated PDF back". The web interface (DT-041) lands with a Markdown run, and the PDF path (DT-039) is proven through the REST API. Neither shows the two together, and the final procedure run (DT-098) would be the first place a gap between them is seen. This ticket closes that gap with an automated browser run and adds no product code.

## Acceptance

A1. When a text PDF is uploaded through the browser with an empty source language, the system shall carry the person from sign in to a downloaded file that opens as a PDF with the page count of the upload and whose extracted text is in the target language. → test: apps/web/e2e/pdf/upload.spec.ts::a PDF is translated through the browser end to end

A2. While the PDF job runs, the system shall show in the browser what the progress view of DT-041 A2 renders from the event stream, which on the PDF path is the state, the stage and, as the part, the number of strings answered so far, and after the job succeeds it shall show the number of blocks the model improved. → test: apps/web/e2e/pdf/progress.spec.ts::state, stage and strings answered are shown during a PDF job and the improved count after it

A3. If a corrupt PDF, a scanned PDF or a PDF over the page cap is uploaded through the browser, then the system shall show the message and the next step that belong to its error code. → test: apps/web/e2e/pdf/errors.spec.ts::corrupt, scanned and oversized PDFs each show their own message

## Test plan

Browser tests run with Playwright against the compose stack with the engine stand-in of DT-074, the stand-in engine binary of DT-059 inside the PDF engine service and the fake model provider, so they run in CI. A1 opens the downloaded file with a PDF library; it does not judge the layout, which DT-039 does.

A3 needs the file checks of DT-054 in the stack. Where they have not landed, the three cases are reported as skipped by name, and the run is complete only when none is skipped; DT-098 repeats them by hand.

## Out of scope

Any change to the interface or the pipeline: a failure found here is fixed in the ticket that owns the code. Layout quality of the output (DT-039). Recovery after a kill (DT-065).

## Open questions

- Whether A3 should make this ticket depend on DT-054. Default: no, so the main proof lands as early as the PDF path does; a skipped case is visible in the run output. A skipped case that is still skipped at the final procedure run would change this to a dependency.
