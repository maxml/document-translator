const pollMs = Number(process.env.WORKER_POLL_INTERVAL_MS);
export async function handle(held, signal, db) {
  void held;
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}
