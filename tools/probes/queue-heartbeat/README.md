# Probe: queue-heartbeat

Measures what keeps a live handler from being delivered twice, and how long an item takes to come back after its worker is killed. Feeds record 0004.

Rerun: `tools/probes/queue-heartbeat/run.sh` (needs Node 24, npm, Docker). The committed output of the last run is `output/run-output.txt`; the run takes about two minutes. The script starts its own PostgreSQL container and stops it by the recorded id; the workers are child processes signalled only through the pid and start time recorded at spawn.

Versions: pg-boss 12.41.0, pg 8.23.1, image `postgres:19`.

## What it does

The expiry window is 10 seconds. With `HEARTBEAT=on` (default) the queue has `heartbeatSeconds: 10` and `expireInSeconds: 600`; the library's `work()` refreshes the heartbeat while the handler runs. Part 1 keeps one handler alive for 30 seconds (three times the window) and prints `deliveries: 1`, the number of times the item was handed to a worker. Part 2 starts a worker whose handler hangs, kills it with SIGKILL and prints the seconds until a second worker receives the item.

`HEARTBEAT=off tools/probes/queue-heartbeat/run.sh` is the mutation: the queue has only `expireInSeconds: 10`, the item expires 10 seconds after it was fetched whether or not its handler is alive, the run prints more than one delivery and exits non-zero. Its output of the last run is `output/mutation-heartbeat-off.txt`.

The mechanism that keeps a live handler from being delivered twice is the heartbeat, not a long expiry: the long `expireInSeconds` only bounds the item, and recovery after a kill takes about the heartbeat window.

## Limits of what was measured

- One item, two workers; no load on the queue.
- The supervisor runs as the migrator role; whether the application role can run it was not measured.
- A killed worker is a SIGKILLed process; a network partition or a paused host was not measured (the stale-worker probe covers a paused worker).
- Timings come from a loaded shared host and vary by about one supervisor interval.
