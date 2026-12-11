# Sources for the upload safety research

Every claim in the report that rests on a document points to one of these. The text of each page was fetched on 2026-12-10 and checked against the quoted sentence; a claim that could not be confirmed this way is marked "not confirmed" in the report and is not used as an argument.

## Upload handling and web security

- File Upload Cheat Sheet, OWASP: https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html. Used for the layers of checking, content disarm for PDF, size limits and replacing the client file name with a generated one. Quote: "For PDF files, extension and signature checks do not detect active content".
- Server-Side Request Forgery Prevention Cheat Sheet, OWASP: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html. Quote: "Domain allowlisting alone does not prevent DNS rebinding."
- API Security Top 10, 2023 edition, OWASP: https://owasp.org/API-Security/editions/2023/en/0x11-t10/ (identifiers API2, API4, API7, API8).
- Web Security Testing Guide, OWASP (master branch, `document/` directory): https://github.com/OWASP/wstg. Identifiers WSTG-BUSL-05, WSTG-BUSL-08, WSTG-BUSL-09, WSTG-INJT-16, WSTG-INJT-24, WSTG-ATHZ-01, WSTG-APIT-06.
- Top 10 for LLM applications, 2025 list, OWASP: https://genai.owasp.org/llmrisk/llm01-prompt-injection/ and the pages for LLM05, LLM06 and LLM10. Quote from LLM01: "it is unclear if there are fool-proof methods of prevention for prompt injection".

## HTTP edge

- Node.js `http` documentation: https://github.com/nodejs/node/blob/main/doc/api/http.md. `connectionsCheckingInterval` defaults to 30000 ms, which is why a configured header timeout of 5 s fires between 30 and 44 s after the connection opens.
- Fastify server reference: https://fastify.dev/docs/latest/Reference/Server/. `requestTimeout` "Default: 0 (no limit)".
- `@fastify/multipart`: https://github.com/fastify/fastify-multipart.

## Scanner

- ClamAV in Docker: https://docs.clamav.net/manual/Installing/Docker.html. "Minimum: 3 GiB", "Preferred: 4 GiB"; `CLAMAV_NO_FRESHCLAMD`.
- Sample `clamd.conf` (`StreamMaxLength`, `MaxFileSize`, `MaxScanSize`): https://github.com/Cisco-Talos/clamav/blob/main/etc/clamd.conf.sample.
- ClamAV release notes, 1.5.4 and 1.5.5: https://github.com/Cisco-Talos/clamav/releases. A vulnerability identifier that was claimed for the PDF parser of the scanner does not appear in these notes; it is "not confirmed" and is not used.

## PDF tools

- qpdf command line: https://qpdf.readthedocs.io/en/stable/cli.html. "A file for which --check reports no errors may still have errors in stream data content".
- pdfid: https://github.com/DidierStevens/DidierStevensSuite.
- pdfcpu: https://github.com/pdfcpu/pdfcpu.

## Isolation

- Dangerzone README and security model: https://github.com/freedomofpress/dangerzone and https://docs.dangerzone.rocks/. "The only thing that leaves the sandbox is a stream of page sizes and raw RGB pixels".
- gVisor with Docker: https://gvisor.dev/docs/user_guide/quick_start/docker/ and https://gvisor.dev/docs/architecture_guide/security/.
- gVisor and Dangerzone: https://gvisor.dev/blog/2024/09/23/safe-ride-into-the-dangerzone/.
- bubblewrap: https://github.com/containers/bubblewrap. nsjail: https://github.com/google/nsjail. Firecracker: https://github.com/firecracker-microvm/firecracker.
- Docker resource constraints: https://docs.docker.com/engine/containers/resource_constraints/. Docker and WebAssembly (marked deprecated by Docker at the time of reading): https://docs.docker.com/desktop/features/wasm/.
- Compose service attributes (`read_only`, `cap_drop`, `security_opt`, `pids_limit`, `mem_limit`, `init`, `tmpfs`) and internal networks: https://github.com/compose-spec/compose-spec.

## Markdown

- markdown-it safety notes: https://github.com/markdown-it/markdown-it/blob/master/docs/safety.md. "Output will be safe without sanitizer" with the default `html: false`.

## Load models

- k6, open and closed models: https://grafana.com/docs/k6/latest/using-k6/scenarios/concepts/open-vs-closed/. "a closed model load test will wait, resulting in increased iteration durations and a tapering off of the arrival rate".
- k6 `constant-arrival-rate` executor: https://grafana.com/docs/k6/latest/using-k6/scenarios/executors/constant-arrival-rate/.
- Artillery arrival phases: https://www.artillery.io/docs/reference/test-script.
- Locust, writing a locustfile (`wait_time`, `constant_throughput`): https://docs.locust.io/en/stable/writing-a-locustfile.html.
- autocannon (`-R` corrects for coordinated omission): https://github.com/mcollina/autocannon.
