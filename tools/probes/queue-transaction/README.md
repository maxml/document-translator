# Probe: queue-transaction

Measures whether a pg-boss job and a ledger row can be written in one PostgreSQL transaction through Prisma, which privileges the application role needs on the queue's own schema when the library's migration is switched off, and that the queue delivers an item again when its worker never completes it. Feeds records 0004 and 0011.

Rerun: `tools/probes/queue-transaction/run.sh` (needs Node 24, npm, Docker). The script starts its own PostgreSQL container, records its id and starts and stops it only by that id, and prints every row to standard output. The committed output of the last run is `output/run-output.txt`; the run takes about four minutes.

Versions: pg-boss 12.41.0, pg 8.23.1, Prisma 7.10.1 (`@prisma/client`, `@prisma/adapter-pg` and the `prisma` CLI), image `postgres:19`. The script prints the registry's latest version of each package on the day of the run; the `prisma` CLI `latest` tag is a release candidate (8.0.0-rc.42), so the stable 7.10.1 is pinned.

## Sections of the output

- A, `ladder.mjs`: the application role gets privileges on schema `pgboss` rung by rung (none, usage, select, insert and update, delete). At each rung a pg-boss started with `migrate: false` runs start, send, fetch, touch, complete and fail. The first rung where all six work is the answer. The same section prints whether the role has CREATE on the schema, EXECUTE on `pgboss.job_now()`, and the result of starting the library as the application role with the migration switched on.
- B, `tx.mjs`: send and ledger row, complete and ledger row, each rolled back and committed (T1 to T4); a Prisma interactive transaction held for 7 seconds with the default timeout and with a raised one (T5); a duplicate ledger key inside a transaction that also sends a job (T6).
- C, `delivery.mjs`: one worker fetches an item and never completes it; a second worker receives it after the expiry. Prints deliveries, completions and the seconds until the item came back.
- D, `source.mjs`: prints the lines of `completeJobsUpdate` and `attemptFence` read from the installed library file, and two facts derived from that text.

## Limits of what was measured

- The migration-on start in section A runs against a schema that is already at the library's current version, so it needs no DDL and succeeds. It does not show that the application role could migrate an older schema.
- The queue supervisor (expiry sweep) runs as the migrator role in section C. Whether the application role can run it was not measured here.
- Timings come from a loaded shared host; the number of seconds in section C is a measurement of one run, not a bound.
- Not measured: other PostgreSQL versions, pooled connections through a proxy, other queue libraries (they are compared in the decision record, not run here).
