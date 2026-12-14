# Queue operations guide

This guide explains how the job queue is run in production. It is written for the people who are on call.

## What the queue does

The queue holds every job until a worker is free. A worker takes one job at a time and reports when it is done.

- Jobs wait in the order they arrive.
- A job that fails is tried again after a short delay.
- A job that fails three times is marked as dead.

## Steps when a worker stops

1. Open the status page and find the worker that stopped.
2. Check the log of that worker for the last job it held.
3. Start the worker again and watch the next three jobs finish.

## Limits

| Setting | Value |
| ------- | ----- |
| Retries | 3 |
| Delay | 30 seconds |

The command below shows the queue length. Run it on the server and do not change it.

```sh
queue-length --watch --interval 5
```

More detail is in the [operations handbook](https://example.org/handbook/queue) and in the [alert rules](https://example.org/alerts).
