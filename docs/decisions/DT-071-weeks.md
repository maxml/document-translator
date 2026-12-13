section: With three more weeks
replaces: With three more weeks

The cut list, in the order it would be taken up:
1. Run a load test through the stack, and measure the cost per document with the model stage running and the latency under concurrent jobs, so that the deadlines rest on a run.
2. Contain the upload: quarantine, a parser sandbox and a malware scan, and edge limits in front of the API.
3. Detect the source language, so a request may leave it out.
4. List jobs and cancel a job.
5. Write the upload history states (`receiving`, `rejected`) and recover the files a kill leaves behind.
6. Add the separate upload route.
7. Commit the OpenAPI file and add the check that fails when it drifts from the code.
8. Add steps after the engine, such as repair of known engine faults and terminology, and glossary management.
9. Add continuous integration that runs the checks on every push.
10. Add subtitle and video input.
11. Build the administrator application.
12. Add paid plans and payments.
Further work that is not on the cut list, in no priority order:
