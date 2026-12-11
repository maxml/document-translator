---
status: accepted
deciders: mliashenko
date: 2026-12-11
confidence: medium
---

# 0021 Parser and PDF engine isolation

## Context and problem statement

Uploaded files are hostile input. Parsers and the PDF engine read them, so the question is where those programs run and what contains them when a file is built to break them. The scanner is one of these programs: it finds known signatures and nothing else and is not protection against unknown malware, so it does not replace containment.

The decision covers the PDF engine, the parser sandbox and the scanner. It sets the process model (who starts a run, who records it, who cleans up after a crash), the limits around a run, and the rule for tool versions. The research behind it is in docs/research/upload-safety/README.md and one probe was run for this record.

## Decision drivers

- A run must end: a hostile file must not be able to hold a worker, memory or process slots without bound.
- A hostile file must not reach the network or write to the root file system of its service.
- A crash of the caller must not leave a run alive that nobody can find.
- The setup must work on every Docker setup a contributor may have, with no host install.
- No application container may hold root on the host.

## Considered options

- A: long-lived locked-down compose services on internal networks, each run a recorded child process of a small supervisor in the service.
- B: a container started per run through the Docker socket.
- C: a stricter sandbox runtime (gVisor), `runtime: runsc` on the service.
- D: a process-level sandbox (bubblewrap, nsjail).
- E: a WebAssembly build of the parser.
- F: micro virtual machines (Firecracker).

## Decision outcome

Chosen option: A, long-lived locked-down compose services on internal networks with each run a recorded child process of a small supervisor in the service, because it works on every Docker setup without a socket or host install, its limits on network, file system, processes, memory and time were measured in the probe, and the recorded pid and start time let a restarted worker clean up what a crashed one left.

### No Docker socket

No application container mounts the Docker socket. The socket is root on the host, it does not exist in the same form on every Docker setup a contributor may have, and containers started through it sit outside the compose project, so a kill of the stack leaves them running with nobody holding their ids. The PDF engine, the parser sandbox and the scanner are compose services on internal networks. The scanner finds known signatures and nothing else and is not protection against unknown malware. The probe service has no bind mount and no volume (the inspect row shows 0).

### Long-lived services

The three services are long-lived, on internal networks, with a read-only root file system, all capabilities dropped, no-new-privileges, a non-root user, and pid and memory limits (the probe used user 65534, 64 processes, 256 MiB, one CPU). A tmpfs mount with uid and gid carries the supervisor socket, because a Docker named volume belongs to root and the non-root service cannot write to it (research report).

### Recorded child

A run is a child process started by the supervisor in the service with a wall-clock deadline. The supervisor returns the child's pid and start time at once, and the caller stores them in the database before the run counts as started.

### Reap at start

At worker start-up the worker asks the supervisor to kill whatever a previous run left, by pid and start time together, never by pid alone and never by name. A process that reuses the pid with another start time is left alone. The evidence is in rows Q7 and Q8 below: the reap of a recorded child killed it after the caller died, and the record with a reused pid and another start time was left alone and that process was alive afterwards.

The pid collision in the probe is staged. The host pid limit is 4194304, so natural reuse is impractical; the record is built from the pid of a live process and the start time of the run that is gone. The decision and the kill are real.

The research report records a mutation: comparing the pid alone made the second row print killed and the run exit 1.

### No Ghostscript

The product runs no Ghostscript.

### Pinned versions

Parser tools are current versions, pinned and listed: qpdf, poppler, MuPDF, pdfcpu, ClamAV and the PDF engine. Each version is read from its registry or release page the day it is pinned and written next to the pin by the ticket that adds the tool (DT-054, DT-059, DT-052). The scanner finds known signatures and nothing else and is not protection against unknown malware.

ClamAV 1.5.5, registry read 2026-12-10. The scanner finds known signatures and nothing else and is not protection against unknown malware.

pdfcpu 0.16.4, registry read 2026-12-10.

### Lab caveat

The lab behind the research used distribution packages of older parsers (qpdf, poppler, MuPDF, Ghostscript). Observations about how those packages behave, in particular which of them hang on a decompression bomb and which removes active content, describe the lab and do not transfer to the pinned current versions.

What transfers is the shape: no tool tells a bomb from a normal file in advance, so limits on memory and time around the run are the control.

### Consequences

- Good, no container holds the Docker socket, so no application container is root on the host and nothing runs outside the compose project.
- Good, every run is recorded with pid and start time before it counts as started, so a restarted worker can end what a crashed one left without touching an unrelated process.
- Good, a deployment target where the stricter runtime is present can turn on `runtime: runsc` on the service; it is off by default because it needs an install and a Docker restart and is not on every Docker setup.
- Bad, containers share the kernel of the host, so a kernel flaw can let a hostile file's parser escape; the limits reduce what a parser can do and do not remove that risk.
- Bad, runs share one service file system on its tmpfs and one memory limit for the whole service, so one run can leave data or pressure for the next.
- Bad, the team owns a small supervisor in each service and its reap logic.

### Measured rows for the choice

- Q1 A: inspect shows ReadonlyRootfs true, CapDrop ALL, no-new-privileges, user 65534, 64 processes, 256 MiB (268435456 bytes), internal network, 0 bind mounts and volumes
- Q2 A: network failed, ENETUNREACH on the TCP connection to a public address, EAI_AGAIN on the name lookup
- Q3 A: root-write failed, EROFS on two paths
- Q4 A: fork bomb stopped, 42 processes started, then EAGAIN, at a limit of 64
- Q5 A: memory overrun killed, SIGKILL, kernel oom_kill count 0 to 1
- Q6 A: a wall-clock deadline of 1500 ms ended the run by SIGKILL with timedOut true
- Q7 A: reap of a recorded child killed it after the caller died; the run was alive after the caller died and not alive after the reap
- Q8 A: reap left the pid-reuse process alone and it was alive afterwards (staged reuse)

### Measured rows against the choice

- Q14 A: the shared kernel is not tested by any row, so the residual risk of a kernel escape is unmeasured
- Q8 A: the reuse row is staged, not natural; it is built from the pid of a live process and the start time of the run that is gone
- Q4 A: the run stopped at the limit with 42 processes started, below the limit of 64; the gap is not explained by the run
- L1 C: lab observation in the research report, not a row of the committed output: gVisor ran the same flags with the same result, so it brings no measured gain in these rows, and its benefit, kernel isolation, is not measured here
- L2 E: lab observation in the research report, not a row of the committed output: a WebAssembly build of MuPDF is AGPL licensed and did not survive the decompression bomb within 30 s in the lab

### Exposure to differences not measured

- D1: exposed (yes) runs of A share one service file system on its tmpfs, where per-run containers would not; ticket: DT-059
- D2: exposed (yes) A runs on the host kernel and does not get the smaller kernel attack surface of gVisor; ticket: DT-059
- D3: exposed (no) the start-up cost of a child process against a container is not decided on speed; ticket: DT-059
- D4: exposed (no) per-run isolation without a service is not needed for the first services; ticket: DT-054
- D5: exposed (yes) A has no separate kernel per run, which micro virtual machines would give; ticket: DT-059
- D6: exposed (yes) the memory limit applies to the whole service, so one run can starve the next; ticket: DT-059

## Pros and cons of the options

### A: long-lived locked-down compose services with a recorded child per run

- Good, it needs no Docker socket and no host install, so it runs on every Docker setup, and the probe measured its limits on network, root file system, processes, memory and time.
- Good, the recorded pid and start time let a restarted worker kill what a crashed one left, by pid and start time together.
- Bad, it shares the host kernel, so a kernel flaw is an escape path the limits do not close.
- Bad, runs share one service file system and one memory limit, so one run can affect the next.

### B: a container per run through the Docker socket

- Good, each run gets a fresh file system and its own memory limit.
- Bad, the socket is root on the host, and containers started through it sit outside the compose project, so a kill of the stack leaves them running with nobody holding their ids.
- Rejected because: the socket is root on the host and does not exist in the same form on every Docker setup.

### C: a stricter sandbox runtime (gVisor, `runtime: runsc` on the service)

- Good, it gives a smaller kernel attack surface than the host kernel (research report), and it is one line on the service.
- Bad, it needs an install and a Docker restart and is not on every Docker setup; its CPU cost was not measured.
- Rejected because: as a default it fails on Docker setups that lack it, so it is off by default and a deployment target where it is present turns it on there.

### D: a process-level sandbox (bubblewrap, nsjail)

- Good, it can isolate each run without a long-lived service and without a container per run.
- Bad, bubblewrap was assessed in the research report as not fitting a compose service, and nsjail was read about and not run.
- Rejected because: bubblewrap does not fit a compose service and nsjail has no measured row to set against option A.

### E: a WebAssembly build of the parser

- Good, the parser runs inside a sandbox boundary in the process that does not give it direct system calls.
- Bad, a WebAssembly build of MuPDF is AGPL licensed and did not survive the decompression bomb within 30 s in the lab (research report).
- Rejected because: the AGPL licence and the failed decompression bomb run in the lab.

### F: micro virtual machines (Firecracker)

- Good, each run gets a separate kernel, so a kernel flaw in the guest does not reach the host kernel.
- Bad, it needs KVM, which is absent on some hosts, and it was not run here.
- Rejected because: KVM is absent on some hosts, so it cannot be the default for every Docker setup.

## Questions asked and results

| Question | Option | Result |
| --- | --- | --- |
| Q1: Does the service inspect as locked down? | A | Yes, read-only root, all capabilities dropped, no-new-privileges, user 65534, 64 processes, 256 MiB, 0 bind mounts and volumes |
| Q2: Does the service block network access? | A | Yes, ENETUNREACH on the TCP connection to a public address, EAI_AGAIN on the name lookup |
| Q3: Can a run write to the root file system? | A | No, EROFS on two paths |
| Q4: Does a process spawning loop stop? | A | Yes, 42 processes started, then EAGAIN, at a limit of 64 |
| Q5: Is a memory overrun killed? | A | Yes, SIGKILL, oom_kill count 0 to 1 |
| Q6: Is a run with a deadline ended? | A | Yes, 1500 ms deadline, SIGKILL, timedOut true |
| Q7: Is a run left by a dead caller killed by pid and start time? | A | Yes, killed, and not alive afterwards |
| Q8: Is a process that reused the pid left alone? | A | Yes, left alone and alive afterwards, staged reuse |
| Q9: Does B run in this probe? | B | not run in the committed probe |
| Q10: Does C run in this probe? | C | not run in the committed probe |
| Q11: Does D run in this probe? | D | not run in the committed probe |
| Q12: Does E run in this probe? | E | not run in the committed probe |
| Q13: Does F run in this probe? | F | not run in the committed probe |
| Q14: Is a kernel escape from the service tested? | A | No row tests it |

## Not tested

- Options B and F were not run: B is forbidden by the rule against the Docker socket, and Firecracker needs KVM.
- nsjail was read about and not run.
- Bubblewrap was assessed as not fitting a compose service and was not run.
- No kernel escape attempt was made.
- No real parser ran inside the service; the children are small test programs.
- No concurrency of runs was tested.
- The number of services that fit in memory was not measured.

## Known differences not measured

- D1: per-run containers (B) give a fresh file system per run, while A shares one service file system between runs on its tmpfs.
- D2: gVisor (C) gives a smaller kernel attack surface at some CPU cost that was not measured.
- D3: a child process starts faster than a container; the start-up cost was not measured.
- D4: bubblewrap or nsjail (D) can isolate per run without a service; this was not measured against A.
- D5: micro VMs (F) isolate with a separate kernel and need KVM, which is absent on some hosts.
- D6: the memory limit applies to the whole service, so one run can starve the next; this was not measured.

## Reproduce

The probe is `tools/probes/parser-isolation`. Run `tools/probes/parser-isolation/run.sh`; the committed output of the quoted run is under `tools/probes/parser-isolation/output/`. Pids and start ticks differ per run.

## Links

- docs/research/upload-safety/README.md
- DT-054
- DT-059
- DT-052
- DT-067
