import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { AppLogger } from '@document-translator/logger';
import { createAppModule } from './app.module';
import type { AppDatabase } from './db';
import { ReportingExceptionFilter } from './common/reporting-exception.filter';
import { createAppMetrics, type AppMetrics } from '@document-translator/telemetry';
import { MetricsHttpInterceptor } from '@document-translator/telemetry/nest';
import { SERVICE_NAME } from './service-name';
import type { Auth } from '@document-translator/auth';
import type { Plans } from '@document-translator/plans';
import { AuthErrorFilter } from './auth/auth-error.filter';
import { ensureFirstAdminFromEnv } from './auth/first-admin';
import multipart from '@fastify/multipart';
import { uploadCeilingBytes } from './jobs/upload-limit';
import { edgeLimitsFrom, installEdgeLimits, type EdgeLimits } from './uploads/edge-limits';

export interface BuildServerDeps {
  database: AppDatabase;
  auth: Auth;
  plans: Plans;
  origins: { user: string; admin: string };
  corsOrigin: string;
  logLevel: string;
  env?: Record<string, string | undefined>;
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
  /** Overrides of the edge limits; the rest come from UPLOAD_MAX_BYTES and the deadlines module. Tests use small values. */
  edge?: Partial<EdgeLimits>;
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
      plans: deps.plans,
      origins: deps.origins,
    }),
    new FastifyAdapter(fastifyLoggerOption),
    { logger: deps.logLevel === 'silent' ? false : ['error', 'warn', 'log'] },
  );

  // Multipart bodies are streamed, never buffered; the file size limit stops an endless body early.
  await app.register(multipart, { limits: { fileSize: uploadCeilingBytes(deps.env ?? process.env), files: 1 } });

  app.useGlobalFilters(new ReportingExceptionFilter(), new AuthErrorFilter());

  // App metrics (§2, OTLP push). Opt-in: `createAppMetrics()` only wires a
  // real OTLP exporter when `OTEL_EXPORTER_OTLP_ENDPOINT` is set — otherwise it is
  // a no-op and the interceptor is a pure passthrough, so the app runs as today.
  const metrics = deps.metrics ?? createAppMetrics(process.env, { serviceName: SERVICE_NAME });
  app.useGlobalInterceptors(new MetricsHttpInterceptor(metrics));
  metrics.start();
  appMetrics.set(app, metrics);

  app.enableCors({
    origin: deps.origins ? [deps.origins.user, deps.origins.admin] : false,
    credentials: true,
    // Sign out is a DELETE and the web app is another origin: without this a browser refuses it at the preflight,
    // because the default list holds only GET, HEAD and POST. Only what the API has routes for is added: no route
    // takes PUT or PATCH, so a cross-origin page is not told it may send them.
    methods: ['GET', 'HEAD', 'POST', 'DELETE'],
    // The web app lives on another origin and names the downloaded file from this header; a browser hides it from
    // script across origins unless the API exposes it.
    // Retry-After lets the page wait as long as a refusal (429, 503) asks before it asks again.
    exposedHeaders: ['Content-Disposition', 'Retry-After'],
  });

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
  // Below the framework: stop reading an oversized or endless body and cut slow headers and slow bodies (DT-055).
  installEdgeLimits(app.getHttpServer(), { ...edgeLimitsFrom(deps.env ?? process.env), ...deps.edge });
  try {
    await ensureFirstAdminFromEnv(deps.auth, deps.env ?? process.env, deps.logger);
  } catch (error) {
    // A start that cannot create its administrator must not leave a half-started server behind.
    await app.close();
    throw error;
  }
  return app;
}
