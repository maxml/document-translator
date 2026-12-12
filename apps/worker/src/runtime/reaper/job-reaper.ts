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
      await options.db.$executeRaw`
WITH due AS (
  SELECT id FROM jobs
  WHERE state NOT IN ('succeeded', 'failed', 'cancelled') AND deadline_at < now()
  ORDER BY deadline_at LIMIT 50
  FOR UPDATE SKIP LOCKED
)
SELECT public.transition_job(id, 'failed', 'job_deadline_exceeded') FROM due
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
