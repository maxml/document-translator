---
id: DT-017
title: Store files behind one interface on named volumes
status: proposed
priority: P1
size: M
risk: high
epic: EP-02
depends_on: [DT-001, DT-016]
owns: [packages/storage/**, compose/volumes.yml, packages/config/src/slices/storage.ts, packages/shared-types/src/errors/storage.ts, packages/shared-types/src/errors/storage.messages.json, docs/decisions/DT-017.md, docs/prompts/DT-017.md]
must_not_touch: [apps/**]
---
## Goal

Uploaded and produced files are written and read through one interface, survive a killed container, and are refused before a single byte is written when the disk is nearly full. Moving to object storage later is a change of driver behind that interface.

## Context

The brief tests the service by killing containers in the middle of a job and expects that nothing is silently lost or corrupted. It also lists resource limits under security.

This project uses the official NestJS packages where one exists for the job, here `@nestjs/storage`: `packages/storage` is built on it, and a test holds that in place. ADR 0010 chooses a named Docker volume behind a `FileStore` interface for the first version, against object storage first and against bytes in PostgreSQL, and names the trigger for moving: a second API instance, or a host whose disk is not durable.

The trade-off is stated and accepted: one host, no replication. ADR 0010 (DT-016) says so in its consequences, this ticket says so where the driver is configured, and DECISIONS.md carries it under "Files on a Docker volume first".

A file exists at its key only when it is complete. A put writes to a temporary name on the same volume, syncs the bytes to disk and then renames, so a process killed in the middle of a put leaves nothing at the key. Temporary files left by a killed process are removed when the store starts.

`compose/volumes.yml` holds the two volumes of the file store and nothing else. Every other service declares its own volumes in its own compose fragment.

Named volumes are created owned by root, so a service that runs as a non-root user cannot write to a new volume unless the image prepares the mount directory. This was observed in a compose run and is fixed here in the image.

Storage names are random ids. The file name the user chose is metadata and is never part of a path.

## Acceptance

A1. The system shall expose one interface `FileStore` with put from a stream, get as a stream, stat and delete, built on `@nestjs/storage`, and every package that reads or writes file bytes shall do so through it. → test: packages/storage/src/surface.spec.ts::file system calls for stored files exist in the driver module only and the module is built on the storage package

A2. If a storage key contains a path separator, a `..` segment, a NUL byte or anything outside the generated id alphabet, then the system shall refuse to construct the key, so that no driver call can receive it. → test: packages/storage/src/key.spec.ts::a key that is not a generated id cannot be constructed

A3. When a file is written and the container is then killed and started again, the system shall return the same bytes: the sha-256 computed on read after the restart shall equal the sha-256 recorded by put. → command: `packages/storage/e2e/run.sh` exits 0

A4. If free space on the volume is under the configured floor, or the declared size would take it under the floor, then the system shall refuse the put with `storage_full` before any byte is written and leave no partial file. → test: packages/storage/src/quota.int.spec.ts::a put under the free space floor is refused with nothing written

A5. If a put stream ends early or fails, then the system shall remove the partial file and report the failure, so that stat never describes a file whose bytes are incomplete. → test: packages/storage/src/partial.int.spec.ts::an interrupted put leaves no file

A6. If the process is killed with SIGKILL in the middle of a put, then the system shall have nothing at the key, because the bytes are written to a temporary name, synced and renamed, and when the store starts again it shall remove the temporary file the killed process left. → test: packages/storage/src/kill-put.int.spec.ts::a put killed half way leaves nothing at the key and its temporary file is removed at start

A7. When the stack starts on a volume that did not exist before, the system shall let the non-root service user create, read and delete a file on it. → command: `packages/storage/e2e/run.sh --fresh-volume` exits 0

A8. The system shall state in the storage config slice and in `packages/storage/README.md` that the first version keeps files on one host with no replication, and shall name the driver setting that selects another backend. → command: `grep -l -i "no replication" packages/config/src/slices/storage.ts packages/storage/README.md` prints both paths

## Test plan

Unit tests cover the key type and the surface rule. Integration tests run the volume driver against a temporary directory. The free space reading is injected, so A4 runs without filling a disk; one case in `packages/storage/e2e/run.sh` uses a small tmpfs mount to show the same refusal with a real full disk.

A3 is the reader test for a stored file as a durable record: the script writes through the interface, records the hash, runs `docker compose kill` on the service that wrote it, starts it again and reads through the interface. The script stops only the containers it started, by the ids it recorded.

A6 writes from a child process that the test pauses after half of the bytes and kills by the pid and start time it recorded. It then asserts that stat and get at the key report no file, starts the store and asserts that the temporary directory is empty.

A1 has an architecture case: `packages/storage` imports `@nestjs/storage`, and no other package does.

A8 does not edit ADR 0010: the record and its statement of the same trade-off belong to DT-016.

Mutation for A2: accept any string as a key; the key test goes red on the `..` case.

Mutation for A3: write to the container's own file system in place of the volume; the restart script goes red.

Mutation for A4: move the free space check after the write; the quota test goes red because a partial file exists.

Mutation for A5: remove the cleanup on stream error; the partial test goes red.

Mutation for A1: replace the storage package with direct file system calls in the module; the architecture case goes red.

Mutation for A6: write straight to the key; the kill test goes red with a partial file at the key.

Mutation for A7: remove the ownership step from the image; the fresh-volume run goes red with a permission error.

## Must not

Build a path from a user-supplied file name or content type. Serve stored files through a static route. Run the service as root to get around volume ownership. Report a put as done before the bytes are synced and renamed. Write to the final key directly. Add another service's volume to `compose/volumes.yml`.

## Out of scope

Quarantine states and the separation of quarantined and released areas (DT-050), whose quarantine volume is declared in its own fragment `compose/quarantine.yml`. Size caps per upload (DT-045, DT-055). An object storage driver. Retention and deletion of old files.

## Open questions

- Value of the free space floor. Default: an absolute 2 GiB with the percentage floor off (0), set in the config slice; the larger of the two applies when a percentage is configured.