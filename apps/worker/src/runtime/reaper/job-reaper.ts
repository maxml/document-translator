import type { DbClient } from '@document-translator/db';

export interface JobReaper {
  stop(): void;
}

export function startJobReaper(options: {
  db: DbClient;
  intervalS: number;
  log(line: Record<string, unknown>): void;
}): JobReaper {
  let running = false;

  const run = async (): Promise<void> => {
    if (running) {
      return;
    }

    running = true;
    try {
      // A job that reached its deadline while an item of it was waiting for an engine that is away (the item's last
      // finished attempt ended in an outage) ends with the code that names the engine.
      await options.db.$executeRaw`
WITH due AS (
  SELECT id FROM jobs
  WHERE state NOT IN ('succeeded', 'failed', 'cancelled') AND deadline_at < now()
  ORDER BY deadline_at LIMIT 50
  FOR UPDATE SKIP LOCKED
)
SELECT public.transition_job(due.id, 'failed', coalesce((
  SELECT item.data->'runtimeOutage'->>'code' FROM pgboss.job AS item
  WHERE item.data->>'jobId' = due.id::text
    AND item.state IN ('retry', 'active')
    AND item.retry_count <= (item.data->'runtimeOutage'->>'attempt')::int + 1
  LIMIT 1
), 'job_deadline_exceeded')) FROM due
      `;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      options.log({ event: 'job_reaper_failed', message });
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void run();
  }, options.intervalS * 1000);

  return {
    stop(): void {
      clearInterval(timer);
    },
  };
}
