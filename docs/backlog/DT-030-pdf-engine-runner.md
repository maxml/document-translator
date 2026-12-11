---
id: DT-030
title: Run the PDF engine as a locked-down long-lived service
status: proposed
priority: P0
size: M
risk: high
epic: EP-03
depends_on: [DT-001, DT-014, DT-095]
owns: [services/pdf-engine/**, compose/pdf-engine.yml, vendor/pdf-engine, packages/pdf/**, packages/config/src/slices/pdf.ts, packages/shared-types/src/errors/pdf.ts, packages/shared-types/src/errors/pdf.messages.json, tools/e2e/pdf-engine/**, docs/decisions/DT-030.md, docs/prompts/DT-030.md]
must_not_touch: [.gitmodules]
---
## Goal

An existing open-source PDF layout engine runs as one long-lived compose service that has no way out to the network and no handle on the host, so a hostile PDF inside it can reach nothing except our translator endpoint.

## Context

The brief's minimum product is "accepts PDF uploads" and "outputs a translated PDF", and the reviewers feed it a corrupt file and kill containers during a run.

DECISIONS.md, "An existing project handles PDF, attached as a submodule": PDF handling is not written here. An existing project is attached as a git submodule with a thin adapter around it, and the README gives the exact clone command. The engine is a copyleft component and runs unmodified in its own container. ADR 0023 records the engine: pdf2zh-next 2.10.2 with BabelDOC 0.7.1, image digest `sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453`. This ticket does not change the engine's code.

No application container mounts the Docker socket. The engine is therefore a service that stays up, started by compose like every other service, and a translation run inside it is a child process (DT-059). The service image is the pinned engine image plus a small supervisor that DT-059 adds under `services/pdf-engine/supervisor/`.

Two observed behaviours of the engine shape this ticket. When no translator is selected it sends text to an external hosted service and prints a warning, so the service configuration names our translator endpoint explicitly. And on an open network it contacts `mobile.events.data.microsoft.com` on port 443 once per run (the egress run in `tools/probes/pdf-engine/`; the content of that call could not be seen). The service therefore sits on a network created as internal, whose only other member is the service that answers its translator calls (the bridge of DT-038, hosted in the worker). This version runs one worker container, so that network has two members; the compose file sets the worker to one replica, and a second worker would have to join the network and be named to each run. In the same run the translation completed on such a network with output identical to the open one, and name resolution and TCP connections to public addresses failed from inside. That network is what blocks the call, and the README says so (DT-070).

The submodule is registered by DT-001 in `.gitmodules`. This ticket owns the submodule directory `vendor/pdf-engine` (the pinned commit) and nothing in `.gitmodules`. It also creates the empty package `packages/pdf`, which DT-059 and DT-038 fill.

## Acceptance

A1. The system shall pin the PDF engine image in `compose/pdf-engine.yml` by the digest recorded in ADR 0023, and the commit of `vendor/pdf-engine` shall be the source tag of the version inside that image as recorded in ADR 0023. → command: `tools/e2e/pdf-engine/pin.sh` exits 0 after comparing the compose digest, the version reported by the image and `git submodule status vendor/pdf-engine`

A2. The system shall run the PDF engine as a long-lived compose service with a read-only root file system, all capabilities dropped, no-new-privileges, a non-root user, a pid limit and a memory limit, with the limits read from configuration and a writable work directory on a volume of its own. → command: `tools/e2e/pdf-engine/hardening.sh` exits 0 after reading each flag back with `docker inspect` and after a write to the root file system and a fork loop inside the container both fail, and `node tools/submodules/compose-check.mjs` exits 0 with `compose/pdf-engine.yml` declaring its `healthcheck` and a `health.probe` label with the service's health address (the grammar of DT-001 A6)

A3. While the service runs with the production configuration, the system shall keep it on an internal network whose only other member is the service that answers its translator calls, shall complete a three-page fixture there, and from inside the engine container name resolution of a public name and a TCP connection to a public address shall both fail, with a packet capture in the engine's network namespace showing the translator endpoint as its only peer and no connection to the telemetry host named in ADR 0023. → command: `tools/e2e/pdf-engine/no-egress.sh` exits 0 and prints `engines: 1 workers: 1 other_members: 0 dns_public: fail tcp_public: fail peers: 1 telemetry_connections: 0`

A4. The system shall configure the engine with an explicit translator setting that points at our translator endpoint, and if the service configuration has no translator setting, then the system shall refuse to start the service. → test: services/pdf-engine/config.spec.ts::a service configuration without an explicit translator setting does not start

A5. The system shall mount the Docker socket into no container, and a compose file that mounts it shall fail the check. → command: `tools/e2e/pdf-engine/no-socket.sh` exits 0 over every file under `compose/` and `docker-compose.yml`, and exits non-zero on the fixture `tools/e2e/pdf-engine/fixtures/socket-mount.yml`

A6. When the repository is cloned without submodules, the system shall build and start the stack exactly as from a clone with them, because nothing at build time or run time reads the submodule content. → command: `tools/e2e/pdf-engine/plain-clone.sh` exits 0 on a clone made without `--recurse-submodules` after `docker compose up --build --wait` reports every service healthy

A7. If a later change makes a build step read `vendor/pdf-engine` while it is empty, then the system shall stop the build within 10 seconds with a message that contains the exact clone command from the README. → test: tools/submodules/preflight.spec.mjs::a build step that needs the empty submodule stops with the clone command

A8. The system shall set the engine's translator timeout explicitly, to the value of the deadlines module (300 seconds), in the service configuration, and when the service runs the value in effect shall be read back from the running engine and equal the configured one, with a translator command that sleeps 90 seconds still answered and one that sleeps past the timeout ended by the engine. → command: `tools/e2e/pdf-engine/translator-timeout.sh` exits 0 and prints `configured=300 effective=300 slept_90=answered slept_past=ended`

## Test plan

The scripts under `tools/e2e/pdf-engine/` run against the real pinned image started by compose. A4 is a unit test over the configuration loader of the service.

A6 and A7 are two separate properties. A6 is the requirement: a plain clone starts. A7 guards the future: the preflight of DT-001 stays in place and is tested on a fixture build step, so it cannot be the reason a plain clone fails today.

Mutation for A2: remove the read-only flag from the compose fragment; the hardening script goes red on the write.

Mutation for A3: attach the service to the default compose network; the no-egress script goes red on the public connection, on `other_members` and on a connection to the telemetry host.

The packet capture sees every packet the engine's namespace sends and the host name of a TLS connection. It does not see inside TLS, so the claim proved is that no other host is reached, on this network of this compose file.

Mutation for A4: default the translator setting when it is missing; the configuration test goes red.

A8 exists because no run has measured the translator timeout: the engine's source gives 60 seconds by default and 300 at most. The script takes about six minutes and runs nightly with the other scripts of this folder. If the engine refuses 300, the script fails and the value in the deadlines module is lowered to what DT-014 A8 observed, which the one start-up check then carries into every duration derived from it.

Mutation for A8: remove the timeout setting from the service configuration; the script goes red with `effective=60` and `slept_90=ended`.

Mutation for A5: add a socket mount to `compose/pdf-engine.yml`; the no-socket script goes red.

Mutation for A6: add a build step that copies from `vendor/pdf-engine`; the plain-clone script goes red.

## Must not

Modify the engine's source or build a patched engine. Mount the Docker socket anywhere. Give the service a route to any host other than the translator endpoint. Edit `.gitmodules`. Start a container per run.

## Out of scope

Runs inside the service, their deadline, their record and the verification of the output (DT-059). The translator endpoint (DT-038). The README sentence about the telemetry host (DT-070). The PDF format adapter and the job handler (DT-039). Recovery after a kill (DT-065). Checks on uploaded PDFs before they reach the engine (DT-054). The measured memory limit value (DT-061 measures it; this ticket ships a configurable default).

## Open questions

- Build the image from the submodule source or pull the published image by digest. Default: the image by digest; the submodule pins the matching source tag for audit and licence. A licence reading that requires building from the pinned source would change this, and A6 would then need the source fetched inside the build.
- Default memory limit before DT-061 has a measured number. Default: 4 GiB, replaced by the measured value.
