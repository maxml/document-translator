export async function handle(held, queue) {
  const mode = process.env.NODE_ENV;
  await queue.fencedWrite(held, async (fenced) => {
    await fenced.$executeRaw`INSERT INTO some_future_table (id) VALUES (1)`;
  }, { rows: 1 });
  return mode;
}
