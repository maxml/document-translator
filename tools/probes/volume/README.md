# Probe: volume

Measures a named Docker volume as the home of uploaded and produced files. Feeds record 0010.

Rerun: `tools/probes/volume/run.sh` (needs Docker; the script pulls its Debian based Node image when the image is not on the machine, and refuses to start when the load average is above 20). The committed output of the last run is `output/run-output.txt`. The script creates its own named volume and its own container, records the container id and the volume name when it creates them, and removes them by those records.

## What the run asks

- A fresh named volume is owned by root: a write by user 10001 is refused until the mount directory is prepared.
- A 32 MiB file is streamed to a temporary name by the non-root user, synced and renamed. The container is killed with SIGKILL and started again, and the sha-256 read back equals the one computed from the stream that was written.
- A writer streaming a 1 GiB file is killed with SIGKILL after at least 128 MiB. Written straight to the final name it leaves a partial file there. Written to a temporary name and renamed at the end it leaves nothing at the final name, only the temporary file. This is the mutation of the run: the write straight to the final name is the mutant.
- A write through a temporary name that is not killed ends with the final name present and the expected sha-256.

## Limits of what was measured

- The container is killed, not the host, so the sync before the rename is not shown to protect against a power cut.
- Object storage and file bytes in the database were not run.
- The sizes at the kill vary from run to run; the committed numbers are those of the committed run.
