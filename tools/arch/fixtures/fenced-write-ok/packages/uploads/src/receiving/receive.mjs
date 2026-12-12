export async function takeLease(db, uploadId) {
  await db.$executeRaw`
    UPDATE uploads SET state = 'receiving' WHERE id = ${uploadId}::uuid AND lease_until < now()
  `;
}
