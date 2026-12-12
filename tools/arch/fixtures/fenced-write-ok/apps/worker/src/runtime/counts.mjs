export async function countDelivery(db, unitId) {
  await db.$executeRaw`
    UPDATE units SET delivery_count = delivery_count + 1 WHERE id = ${unitId}::uuid
  `;
}
