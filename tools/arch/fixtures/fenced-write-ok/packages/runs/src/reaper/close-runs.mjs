export async function closeRun(db, runId, token) {
  await db.$executeRaw`
    UPDATE runs SET state = 'closed' WHERE id = ${runId}::uuid AND token = ${token}
  `;
}
