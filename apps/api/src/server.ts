import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { AppLogger } from '@document-translator/logger';
import { createAppModule } from './app.module';
import { parseCorsOrigins } from './config/cors';
import type { AppDatabase } from './db';
import { ReportingExceptionFilter } from './common/reporting-exception.filter';
import { createAppMetrics, type AppMetrics } from '@document-translator/telemetry';
import { MetricsHttpInterceptor } from '@document-translator/telemetry/nest';
import { SERVICE_NAME } from './service-name';
import type { AuthService } from './auth';

export interface BuildServerDeps {
  database: AppDatabase;
  auth: AuthService;
  corsOrigin: string;
  logLevel: string;
  /**
   * Structured (pino) logger used as Fastify's logger instance so request logs
   * are emitted in the telemetry §3.1 shape (see @document-translator/logger).
   * Omitted (e.g. in tests) means no request logging: there is no second logger
   * built from raw pino options, which would carry no final-line redaction.
   */
  logger?: AppLogger;  /**
   * App metrics (§2, OTLP push). Omitted → built from the environment via
   * `createAppMetrics()`, which is a disabled no-op unless `OTEL_EXPORTER_OTLP_ENDPOINT`
   * is set. Tests inject an instance backed by an in-memory reader.
   */
  metrics?: AppMetrics;
}


// The metrics surface wired into a built app (see `AppMetrics`). Kept in a WeakMap
// like the realtime adapter so the shutdown path can flush and stop the exporter.
const appMetrics = new WeakMap<object, AppMetrics>();

/** The {@link AppMetrics} wired into a built app, for the shutdown/flush path. */
export function getAppMetrics(app: NestFastifyApplication): AppMetrics | null {
  return appMetrics.get(app) ?? null;
}

export async function buildServer(deps: BuildServerDeps): Promise<NestFastifyApplication> {
  // Prefer the shared structured logger as Fastify's logger instance so HTTP
  // request logs conform to the telemetry §3.1 shape and pass the final-line
  // redaction (the request line's `req.url` query is masked there). When no logger
  // is provided (tests), or the level is silent, Fastify's own logger stays off.
  const fastifyLoggerOption =
    deps.logger && deps.logLevel !== 'silent'
      ? { loggerInstance: deps.logger }
      : { logger: false as const };

  const app = await NestFactory.create<NestFastifyApplication>(
    createAppModule({
      database: deps.database,
      auth: deps.auth,
    }),
    new FastifyAdapter(fastifyLoggerOption),
    { logger: deps.logLevel === 'silent' ? false : ['error', 'warn', 'log'] },
  );

  app.useGlobalFilters(new ReportingExceptionFilter());

  // App metrics (§2, OTLP push). Opt-in: `createAppMetrics()` only wires a
  // real OTLP exporter when `OTEL_EXPORTER_OTLP_ENDPOINT` is set — otherwise it is
  // a no-op and the interceptor is a pure passthrough, so the app runs as today.
  const metrics = deps.metrics ?? createAppMetrics(process.env, { serviceName: SERVICE_NAME });
  app.useGlobalInterceptors(new MetricsHttpInterceptor(metrics));
  metrics.start();
  appMetrics.set(app, metrics);

  // Shared parsing (see config/cors): a lone `*` reflects any origin (dev only -
  // the prod config guard rejects any wildcard), otherwise an explicit allow-list.
  const parsedOrigins = parseCorsOrigins(deps.corsOrigin);
  const origins = parsedOrigins === '*' ? true : parsedOrigins;
  app.enableCors({ origin: origins, credentials: true });

  const openApiConfig = new DocumentBuilder()
    .setTitle('Document Translator API')
    .setVersion('0.0.1')
    .addTag('health', 'Liveness and readiness')
    .addTag('users', 'Example CRUD on User model')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, openApiConfig), {
    jsonDocumentUrl: 'docs/json',
  });

  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}
