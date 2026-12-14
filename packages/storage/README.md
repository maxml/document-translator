# Storage

`@document-translator/storage` exposes the single `FileStore` interface: put from a stream, get as a stream, stat, and delete. The volume driver is built on `LocalDisk` from the official `@nestjs/storage` package, and stored file bytes cross the file system only in that driver.

## Writes and keys

A put checks volume space before reading its source and refuses with `storage_full` when the free space, or the free space after a declared size, would fall below the configured floor, before any byte is written. It otherwise writes to a temporary name in a temporary directory on the same volume, syncs the bytes, and renames the temporary file to the key; the put resolves only after the rename, so nothing exists at the key until the file is complete. A put stops and removes its temporary file as soon as the bytes read pass the declared size, and a declared size that is not a non-negative integer is refused before anything is read; a put without a declared size re-checks the floor at every mebibyte. Creating a store removes temporary files left by a killed process without removing stored files, and never the in-flight put of another live process: it removes only a temporary file that is stale (not written for an hour) or whose owner process is gone.

Storage keys are fresh random ids written as 32 lowercase hexadecimal characters. The file name a user chose is metadata and is never part of a path.

## Volumes and configuration

`compose/volumes.yml` declares only `uploaded_files` and `produced_files`, mounted at `/data/uploads` and `/data/results`. The image creates both mount directories and gives them to uid and gid 10001, so a fresh named volume copies ownership that lets the non-root service user write.

The configuration slice provides these settings and local values:

- `STORAGE_DRIVER`: `volume`.
- `STORAGE_FREE_FLOOR_BYTES`: `2147483648` (2 GiB).
- `STORAGE_FREE_FLOOR_PERCENT`: `0` (off).
- `STORAGE_UPLOAD_ROOT`: `/data/uploads`.
- `STORAGE_RESULT_ROOT`: `/data/results`.

The effective free-space floor is the larger of the byte floor and the percentage of the volume. The first version keeps files on one host with no replication, so losing the host loses the files. `STORAGE_DRIVER` is the setting that selects another backend; only `volume` exists today.

## Tests

Run unit tests with `jest --config packages/storage/jest.config.js` and integration tests with `jest --config packages/storage/int/jest.config.js`.

Run the container restart check with `packages/storage/e2e/run.sh` and the fresh-volume check with `packages/storage/e2e/run.sh --fresh-volume`.
