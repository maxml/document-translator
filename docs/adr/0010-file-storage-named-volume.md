---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---
# 0010 File storage: a named Docker volume behind a storage interface

## Context and problem statement

The service takes uploaded documents and produces translated files, and it keeps both. Both kinds of file need a home that survives a restart.

Reviewers kill and restart containers during a run and expect that nothing is silently lost or corrupted. Resource limits are part of the security review.

The product runs on one host with Docker Compose. Files live on a named volume behind a storage interface called FileStore, with put from a stream, get as a stream, stat and delete. The interface is built on the official NestJS storage package, which is new. The package itself was not run in this probe. Moving to S3-compatible object storage later is a driver change behind that interface. The implementation is ticket DT-017 and depends on this record. Quarantine volumes are ticket DT-050 and are out of scope.

Only the named volume was run. Object storage and file bytes in the database were compared by reasoning, not run.

## Decision drivers

- A file written and acknowledged keeps its exact bytes after a container is killed and started again.
- A writer killed in the middle of a write never leaves a partial file at the name the application reads.
- Fewest services in the compose file for the first version.
- A later move to object storage must not change callers.
- A non-root service user can write to the volume.

## Considered options

- A named Docker volume behind a storage interface
- Object storage from the first version
- File bytes in the database

## Decision outcome

Chosen option: A named Docker volume behind a storage interface, because a killed container lost no acknowledged file (Q1), a writer killed in the middle of a write through a temporary name left nothing at the final name (Q3), and a write through a temporary name that was not killed arrived with the expected sha-256 (Q5).

### Consequences

- Good, a killed container loses no acknowledged file (Q1).
- Good, no extra service in the compose file.
- Good, callers see only FileStore, so a driver change moves the files.
- Bad, one host and no replication.
- Bad, a non-root user cannot write to a fresh volume without preparation (Q2).
- Bad, the volume does not protect against a partial file by itself (Q4).
- Bad, the quota check is the project's own code.

### Measured rows for the choice

- Q1 A named Docker volume behind a storage interface: `written: 33554432 bytes, sha-256 5ef182b1329713c4c8244ed5eafd89c5aa62958d82037c0a20077337bfb4535e`; `container killed with SIGKILL, state: exited, exit code 137`; `container started again, state: running`; `read back after restart: sha-256 5ef182b1329713c4c8244ed5eafd89c5aa62958d82037c0a20077337bfb4535e`; `sha-256 read back equals the one written: yes`
- Q3 A named Docker volume behind a storage interface: `write through a temporary name, killed after at least 134217728 bytes: final name exists: no, temporary name left: yes, size 145752064 bytes`
- Q5 A named Docker volume behind a storage interface: `write through a temporary name, not killed: final name exists: yes, sha-256 equals the expected one: yes`

### Measured rows against the choice

- Q2 A named Docker volume behind a storage interface: `fresh volume, write as user 10001: refused (exit 1)`; `volume prepared: /data owned by 10001:10001`; `user in container: uid 10001`. A fresh named volume refuses a non-root writer until the mount directory is prepared, which DT-017 does in the image.
- Q4 A named Docker volume behind a storage interface: `write straight to the final name, killed after at least 134217728 bytes: final name exists: yes, size 138412032 bytes of 1073741824, complete: no`. The volume alone does not protect a reader, because a writer that writes straight to the final name leaves a partial file there. The guard is the write rule of ticket DT-017: a temporary name, a sync and a rename.

### Exposure to differences not measured

Each difference listed under the known differences section is marked below with whether this decision is exposed to it.

- D1: exposed (no); ticket: DT-017; the object storage driver was not run
- D2: exposed (no); ticket: DT-017; file bytes in the database were not measured
- D3: exposed (yes); ticket: DT-017; durability across loss of the host or a power cut was not measured
- D4: exposed (yes); ticket: DT-017; the free-space quota refusal was not run
- D5: exposed (yes); ticket: DT-017; two writers of one key and a read during a write were not run
- D6: exposed (no); ticket: DT-017; a network file system and other volume drivers were not run
- D7: exposed (yes); ticket: DT-017; backup and restore of the volume were not measured

### Trigger

Move to object storage when a second API instance is deployed, or when the deployment target's host disk is not durable.

Either one makes a volume on one host the wrong place for the files.

### Code changes

The move to object storage needs the following code changes.

- (1) An object storage driver behind FileStore, selected by the driver setting, with no change in callers.
- (2) Put becomes one upload that becomes visible at the key only when complete, a multipart upload completed at the end, and incomplete uploads are expired by a bucket rule, replacing the temporary name, sync and rename.
- (3) The start-up removal of leftover temporary files goes away.
- (4) The free-space check on the volume is replaced by a per-account byte counter, because a bucket has no free space to read.
- (5) The two volumes leave the compose file, and the endpoint, bucket and credentials are added to configuration and secrets.
- (6) Existing files are copied from the volume to the bucket with a sha-256 check against the stored value before the driver setting is switched.
- (7) The kill test is rerun against the bucket.

These are required changes, found by reasoning, not run.

### Single host

The first version accepts these trade-offs knowingly.

- One host, no replication.
- The volume lives on the disk of that host, so losing the host loses the files.
- There is no second copy and no failover.
- Backups are not part of the first version.

Q1 shows survival of a killed container, not of a lost host.

### Quota

A quota check runs before an upload is accepted: the put reads the free space of the volume and refuses with a storage_full error before any byte is written when the declared size would take it under a configured floor.

This check is implemented and measured in ticket DT-017 and was not run in this probe.

## Pros and cons of the options

### A named Docker volume behind a storage interface

- Good, a killed container lost no acknowledged file in the run (Q1).
- Good, no extra service in the compose file, and callers see only FileStore.
- Bad, one host and no replication, so losing the host loses the files.
- Bad, a fresh volume refuses a non-root writer (Q2) and a write straight to the final name leaves a partial file (Q4), so the image preparation and the write rule of DT-017 are needed.

### Object storage from the first version

- Good, files survive the loss of one host and several API instances can share them.
- Bad, an S3-compatible server is one more service with credentials, a bucket and its own failure modes in a single-host compose file.
- Rejected because: nothing in the first version needs a second instance, the extra service and its credentials are cost without a use, and no run was made.

### File bytes in the database

- Good, one store and one backup, and a write commits or rolls back with the row.
- Bad, large files grow the table and its backups and write-ahead log, and streaming a large file out of the database needs large-object handling.
- Rejected because: files of tens or hundreds of megabytes would load the database that also carries the queue and the ledger, and the answer was reached by reasoning, not by a run.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 File written to the volume (probe volume, section A) | A named Docker volume behind a storage interface | `written: 33554432 bytes, sha-256 5ef182b1329713c4c8244ed5eafd89c5aa62958d82037c0a20077337bfb4535e` | volume/run-output.txt:12 |
| Q1 Container killed and started again (probe volume, section A) | A named Docker volume behind a storage interface | `container killed with SIGKILL, state: exited, exit code 137`; `container started again, state: running` | volume/run-output.txt:13-14 |
| Q1 File read back after the restart (probe volume, section A) | A named Docker volume behind a storage interface | `read back after restart: sha-256 5ef182b1329713c4c8244ed5eafd89c5aa62958d82037c0a20077337bfb4535e`; `sha-256 read back equals the one written: yes` | volume/run-output.txt:15-16 |
| Q2 Non-root user on a fresh volume, write refused | A named Docker volume behind a storage interface | `fresh volume, write as user 10001: refused (exit 1)` | volume/run-output.txt:7 |
| Q2 Non-root user on a fresh volume, volume prepared | A named Docker volume behind a storage interface | `volume prepared: /data owned by 10001:10001` | volume/run-output.txt:8 |
| Q2 Non-root user on a fresh volume, user in the container | A named Docker volume behind a storage interface | `user in container: uid 10001` | volume/run-output.txt:10 |
| Q3 Writer killed in the middle of a write through a temporary name | A named Docker volume behind a storage interface | `write through a temporary name, killed after at least 134217728 bytes: final name exists: no, temporary name left: yes, size 145752064 bytes` | volume/run-output.txt:19 |
| Q4 Writer killed in the middle of a write straight to the final name (the mutant) | A named Docker volume behind a storage interface | `write straight to the final name, killed after at least 134217728 bytes: final name exists: yes, size 138412032 bytes of 1073741824, complete: no` | volume/run-output.txt:18 |
| Q5 Write through a temporary name that is not killed | A named Docker volume behind a storage interface | `write through a temporary name, not killed: final name exists: yes, sha-256 equals the expected one: yes` | volume/run-output.txt:20 |
| Q6 Mutation verdict | A named Docker volume behind a storage interface | `mutant: the write straight to the final name left a partial file at the final name`; `guard: the write through a temporary name left nothing at the final name` | volume/run-output.txt:22-23 |

## Not tested

- Object storage and its driver.
- File bytes in the database.
- The official NestJS storage package and its volume driver.
- Loss of the host or a power cut: the probe kills the container, not the machine, so the sync before the rename is not shown to protect against power loss.
- The free-space check.
- Two writers of one key.
- A volume on a network file system.
- Backup and restore of a volume.

## Known differences not measured

- D1: the object storage driver of the storage package, and object storage latency and consistency, were not run.
- D2: file bytes in the database, row size, backup size and streaming were not measured.
- D3: durability across loss of the host or a power cut was not measured.
- D4: the free-space quota refusal was not run.
- D5: two writers of one key and a read during a write were not run.
- D6: a volume on a network file system and other volume drivers were not run.
- D7: backup and restore of the volume were not measured.

## Reproduce

The probe lives in one directory, tools/probes/volume, and it is run with the command tools/probes/volume/run.sh.

The committed output is in its output/ folder.

The run needs Docker and pulls its Debian based Node image when the image is not on the machine.

## Links

- DT-016
- DT-017
- DT-050
