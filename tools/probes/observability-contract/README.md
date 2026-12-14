# Probe: observability-contract

Starts a minimal service that carries the observability contract and measures it next to the cost of a monitoring stack. Feeds record 0015.

Rerun: `tools/probes/observability-contract/run.sh` (needs Node and Docker, and the registry access Docker needs to pull three images; refuses to start when the load average is above 20). The committed output of the last run is `output/run-output.txt`. `tools/probes/observability-contract/run.sh --mutation` stores no trace id on the queued job and must fail on the handler's log lines (committed as `output/mutation-drop-trace.txt`).

## What the run asks

- One trace id on the HTTP request, on the line written when a job is queued, and on both log lines of the handler that takes the job from the queue.
- The metrics endpoint parses in the open text format (a strict reader in `measure.mjs`: HELP and TYPE lines, samples, a final `# EOF`).
- The health endpoints answer.
- The resident memory and the time to the first answer of the service, and the resident memory and the time to readiness of three containers (a metrics store, a dashboard and a log store) started idle with default settings.

The service is `service.mjs`: no dependency, an in-process queue. It demonstrates the contract; it is not the product's API or worker, and record 0015 says which parts of the contract the product's code has today.

## Limits of what was measured

- The monitoring containers run idle, with nothing scraped and no log shipped, so their memory is a floor and grows with data.
- The image pull time is not part of the start time.
- The service has a queue in the same process; propagation across a real queue table and a second process is not shown here.
- Memory is read once, fifteen seconds after the last container was ready.
