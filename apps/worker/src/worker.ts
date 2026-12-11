import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

/**
 * Exposes liveness information for the worker process.
 */
@Controller()
export class HealthController {
  @Get('healthz/live')
  live(): { status: string; service: string } {
    return { status: 'ok', service: 'worker' };
  }
}

@Module({
  controllers: [HealthController],
})
export class WorkerModule {}

/**
 * Creates and initializes the worker application without starting the
 * HTTP listener.
 */
export async function buildWorker(): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    WorkerModule,
    new FastifyAdapter(),
    { logger: false },
  );

  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return app;
}
