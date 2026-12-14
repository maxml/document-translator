import 'reflect-metadata';
import { buildWorker } from './worker';

async function bootstrap(): Promise<void> {
  const app = await buildWorker();

  const port = Number(process.env.PORT ?? 4100);
  await app.listen(port, '0.0.0.0');

  const shutdown = async (): Promise<void> => {
    await app.close();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

