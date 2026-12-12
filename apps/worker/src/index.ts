import 'reflect-metadata';
import { startWorker } from './main';
import { buildWorker } from './worker';

async function bootstrap(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required');
  // A refused start (deadline relations, hooks) rejects here, before the health endpoint is served.
  await startWorker({ databaseUrl });

  const app = await buildWorker();

  const port = Number(process.env.PORT ?? 4100);
  await app.listen(port, '0.0.0.0');

  // SIGTERM is handled by the worker runtime: it releases the item in hand and exits.
  process.on('SIGINT', () => {
    void app.close().then(() => process.exit(0));
  });
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

