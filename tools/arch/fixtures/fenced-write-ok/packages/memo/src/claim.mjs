export async function claimMemo(db, key, holder) {
  await db.$executeRaw`
    INSERT INTO memo_claims (key, holder) VALUES (${key}, ${holder})
  `;
}
