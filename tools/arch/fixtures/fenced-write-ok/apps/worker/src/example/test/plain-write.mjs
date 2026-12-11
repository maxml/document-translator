export async function testWrite(db) {
  await db.$executeRaw`
    DELETE FROM turns
  `;
}
