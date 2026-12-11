---
status: accepted
deciders: mliashenko
date: 2026-12-11
confidence: medium
---

# 0022 Load test tool and arrival model
## Context and problem statement
The upload service receives arrivals that do not wait for earlier requests. The load test needs an arrival model that can show the effect of a stall without hiding arrivals the test failed to send.
## Decision drivers
- Represent arrivals independently of earlier request completion.
- Report latency alongside dropped iterations and failed requests.
- Use a probe result to compare the selected model with a closed model.
## Considered options
- (A) k6 with arrival-rate executors (open model)
- (B) k6 or any tool with a fixed number of looping virtual users (closed model)
- (C) autocannon with a fixed request rate
- (D) Artillery with arrival phases
- (E) Locust
## Decision outcome
Chosen option: (A) k6 with arrival-rate executors (open model), because the probe shows that it makes the injected stall visible in p95 while reporting dropped iterations and failed requests.
### Open model scope
For an upload service whose arrivals do not wait for earlier requests, the open model is the right one, and a run reports dropped iterations and failures next to the latency.
The closed model remains the right one for a system where a fixed set of clients waits for each answer, for example a batch of workers pulling jobs, and for finding the saturation throughput of a service; this record does not choose it for those, and DT-061 must say which it is measuring.
### Dropped iterations
With too few virtual users the arrivals that find none free are not sent, the latency looks healthy, and only the dropped-iterations counter shows the run failed to offer the load; a run therefore reports dropped iterations and failed requests next to p95, and a run with dropped iterations above the probe's stated bound of at most 50 of 1000 is not a valid latency result.
### Consequences
- Good, the open arrival model exposes the injected stall in p95 and shows whether the offered load was sent.
- Good, dropped iterations and failed requests accompany latency so a false pass from an undersized run can be identified.
- Bad, the open model requires sizing a maximum number of virtual users and can produce a false pass when that limit is too low.
### Measured rows for the choice
- Q1 A: with a 3000 ms stall injected once 5 s into a 20 s run, 50 arrivals per second made 1000 requests with p95 1993.08 ms and max 2996.78 ms; the stall is visible in p95.
### Measured rows against the choice
- Q2 B: with the same stall, 5 looping users made 25223 requests with p95 7.12 ms and max 2999.56 ms; the stall is invisible in p95.
- Q3 A with 10 virtual users: 861 requests, p95 5.08 ms, 140 dropped iterations, and 0 failed requests; latency looks healthy while 140 of the 1000 arrivals were never sent, so the open model is easy to misconfigure into a false pass.
- Q4 B: the closed run needed less setting up because it had no maximum virtual users to size.

### Exposure to differences not measured
- D1: exposed (no), the load test is written by the team that owns the k6 scripts; ticket: DT-061
- D2: exposed (yes), a single request shape cannot carry the upload and poll sequence of the load test; ticket: DT-061
- D3: exposed (no), the load test needs HTTP only; ticket: DT-061
- D4: exposed (yes), the generator runs on the same machine as the stack in the load test; ticket: DT-061
- D5: exposed (yes), the load test must say whether it measures saturation or latency under a fixed arrival rate; ticket: DT-061

## Pros and cons of the options
### (A) k6 with arrival-rate executors (open model)
- Good, the committed probe shows the injected stall in p95 and reports dropped iterations.
- Bad, too few virtual users can leave arrivals unsent while latency looks healthy.
### (B) k6 or any tool with a fixed number of looping virtual users (closed model)
- Good, a closed run finds saturation throughput directly and needs less setup because it has no maximum virtual users to size.
- Bad, the probe's closed run hides the injected stall in p95.
- Rejected because: clients that wait for earlier responses do not represent this service's independent arrivals.
### (C) autocannon with a fixed request rate
- Good, a single command and smaller footprint make it a lightweight way to issue a fixed request rate.
- Bad, it supports one request shape per run, and it has no committed probe output for this decision.
- Rejected because: one request shape per run cannot carry an upload followed by status polling, and no committed run shows its behavior.
### (D) Artillery with arrival phases
- Good, YAML phases and plugins for other protocols support varied arrival schedules and protocol needs.
- Bad, it has no committed probe output for this decision.
- Rejected because: no committed run shows its behavior and the chosen tool already covers arrival phases with a probe that reproduces.
### (E) Locust
- Good, Python scenarios suit a Python team and complex user flows.
- Bad, without a wait time its arrivals behave like a closed model, and it has no committed probe output for this decision.
- Rejected because: that closed behavior does not represent arrivals that proceed without waiting for earlier requests.
## Questions asked and results
| Question | Option | Result |
|---|---|---|
| Q1 Does the open model show the stall in p95? | A | Yes, p95 1993.08 ms among 1000 requests. |
| Q2 Does the closed model show a 3 s stall in p95? | B | No, p95 7.12 ms among 25223 requests; the max 2999.56 ms shows it. |
| Q3 Does an open run with too few virtual users report the problem in latency? | A with 10 virtual users | No, p95 5.08 ms; only the 140 dropped iterations show it. |
| Q4 Which run needed less setup? | B | The closed run needed less setting up, with no maximum virtual users to size. |
| Q5 Does autocannon run in the committed probe? | C | Not run in the committed probe. |
| Q6 Does Artillery run in the committed probe? | D | Not run in the committed probe. |
| Q7 Does Locust run in the committed probe? | E | Not run in the committed probe. |
## Not tested
Autocannon, Artillery, and Locust were observed in the lab only, not in the committed probe output; the research report says autocannon with a fixed rate and Artillery with an arrival rate behaved like the open model, and Locust without a wait time behaved like the closed model. There was no run against the real upload service, no run with uploads of real size, only one stall shape of 3000 ms once, and only a loopback mock.
## Known differences not measured
- D1: Locust (E) writes scenarios in Python, which suits a Python team and complex user flows; this was not measured against k6 scripts.
- D2: autocannon (C) is a single command with no script and a smaller footprint, but one request shape per run.
- D3: Artillery (D) uses YAML phases and has plugins for other protocols.
- D4: k6 runs as a container with its own memory and CPU use, so on a loaded laptop the load generator can be the limit; this was not measured.
- D5: a closed run finds the saturation throughput directly; the open run needs several rates to find it.
## Reproduce
Run `tools/probes/load-model/run.sh`; the committed output of the quoted run is under `tools/probes/load-model/output/`; timings differ per run and the order of magnitude, not the value, is what reproduces.
## Links
- docs/research/upload-safety/README.md
- DT-061
