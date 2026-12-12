export async function handle(held, signal, db) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO turns (job_id, unit_id, text) VALUES (${held.data.jobId}::uuid, ${held.data.unitId}::uuid, ${'x'})`;
  });
}
