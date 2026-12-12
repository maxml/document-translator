export async function failJob(db, jobId) {
  await db.$queryRaw`
    SELECT transition_job(${jobId}::uuid, 'failed', 'job_deadline_exceeded')
  `;
}
