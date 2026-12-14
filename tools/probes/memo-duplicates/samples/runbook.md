# Queue worker runbook

This runbook describes how to operate the queue worker that processes uploaded documents.

## Overview

The worker reads jobs from the queue, processes them one at a time and writes the result to the database. A job that fails is retried later.

## Configuration

Every setting is read from the environment when the worker starts.

| Setting | Default | Meaning |
|---|---|---|
| WORKER_CONCURRENCY | 4 | Number of jobs processed in parallel |
| WORKER_RETRIES | 3 | Number of attempts before a job is marked failed |
| WORKER_TIMEOUT | 30 | Seconds before a single attempt is abandoned |
| WORKER_LOG_LEVEL | info | Verbosity of the log output |

Restart the worker after changing any of these settings.

### Concurrency

Raise WORKER_CONCURRENCY only if the database has spare connections. Each parallel job holds one connection.

Restart the worker after changing any of these settings.

### Retries

A retry waits longer each time. After the last attempt the job is marked failed and an alert is raised.

Restart the worker after changing any of these settings.

## Operations

- Check the queue length before every deployment
- Drain the queue before stopping the worker
- Check the queue length before every deployment
- Never delete a job by hand

### Starting the worker

Run the start command and wait until the health endpoint answers. The health endpoint returns the number of jobs in progress.

### Stopping the worker

Drain the queue first. Then send the stop signal and wait until the health endpoint stops answering.

## Troubleshooting

If a job stays in progress for longer than the timeout, see the troubleshooting section of the monitoring guide.

| Symptom | Cause | Fix |
|---|---|---|
| Jobs pile up | Concurrency too low | Raise WORKER_CONCURRENCY |
| Jobs fail at once | Database unreachable | Check the connection string |
| Jobs fail after a delay | Timeout too short | Raise WORKER_TIMEOUT |

If a job stays in progress for longer than the timeout, see the troubleshooting section of the monitoring guide.

## Contact

Ask in the operations channel if none of the steps above helps.
