export async function handle(held, signal, db) {
  await db.$queryRaw`
    SELECT append_job_event(${held.data.jobId}::uuid, 'note', '{}'::jsonb)
  `;
}
