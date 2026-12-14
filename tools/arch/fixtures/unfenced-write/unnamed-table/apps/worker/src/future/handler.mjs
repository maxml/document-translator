export async function handle(held, signal, db) {
  await db.$transaction((tx) =>
    tx.$executeRaw`INSERT INTO future_table_xyz (id) VALUES (1)`,
  );
}
