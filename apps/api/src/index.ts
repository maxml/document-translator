// Opt-in OTLP tracing — MUST be the first import so the OTel instrumentations
// patch http/nest before those libraries load. A no-op returning a null handle
// unless OTEL_EXPORTER_OTLP_ENDPOINT is set (§5). See ./instrument.
import { tracingHandle } from './instrument';
import 'reflect-metadata';
import { appServiceName, createLogger, defineMessages } from '@document-translator/logger';
import { assertDeadlines, loadDeadlines, HANDLER_KINDS } from '@document-translator/config';
import { loadConfig } from './config';
import { createAuth } from './auth';
import { createPlans } from '@document-translator/plans';
import { getDatabase, disconnectDatabase } from './db';
import { buildServer, getAppMetrics } from './server';
import { reportError } from './error-reporter';
import { composeIntake } from './jobs/compose-intake';
import { apiStartupChecks } from './generated/startup-checks';

// The app's structured logger (structured, one JSON object per line). service/env/version and the
// level resolve from the environment (SERVICE_NAME/NODE_ENV/APP_VERSION/LOG_LEVEL);
// `name` is the same resolver tracing and metrics use: SERVICE_NAME when injected,
// else this literal, so logs and spans name one service.
const logger = createLogger({ name: appServiceName('document-translator-api') });

// J5: a log `msg` is written only when it is a registered fixed text.
defineMessages(['listening', 'shutdown', 'fatal bootstrap error'] as const);

async function main(): Promise<void> {
  const cfg = loadConfig();
  // Check deadline relations before accepting requests.
  try {
    const deadlines = loadDeadlines(process.env);
    assertDeadlines(deadlines, HANDLER_KINDS, { pages: 3 });
    assertDeadlines(deadlines, HANDLER_KINDS, { pages: deadlines.base.PAGE_CEILING });
  } catch (error) {
    // The structured logger hides error messages; the operator needs both values of the relation.
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    throw error;
  }

  // Start-up checks of every feature run before the process listens; a failed check stops the start.
  for (const check of apiStartupChecks) {
    await check.module.startup({ databaseUrl: cfg.DATABASE_URL });
  }

  const database = getDatabase();
  await database.connect();
  const auth = createAuth({ databaseUrl: cfg.DATABASE_URL });
  const plans = createPlans({ databaseUrl: cfg.DATABASE_URL });
  const origins = {
    user: process.env.USER_APP_ORIGIN ?? 'http://localhost:3000',
    admin: process.env.ADMIN_APP_ORIGIN ?? 'http://localhost:3100',
  };

  // The real intake behind the routes. A missing or malformed storage or engine setting, or a file store root that
  // cannot be opened, stops the start here with the variable named.
  const intake = await composeIntake(cfg.DATABASE_URL);

  const app = await buildServer({
    database,
    auth,
    plans,
    origins,
    corsOrigin: `${origins.user},${origins.admin}`,
    logLevel: cfg.LOG_LEVEL,
    logger,
  });

  await app.listen(cfg.PORT, '0.0.0.0');
  logger.info({ port: cfg.PORT }, 'listening');

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutdown');
    await app.close();
    // Flush and stop the metrics exporter (no-op when metrics are disabled).
    await getAppMetrics(app)?.shutdown();
    await intake?.close();
    await auth.close();
    await plans.close();
    await disconnectDatabase();
    // Flush buffered spans before exit (no-op when tracing is disabled).
    await tracingHandle?.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  // Keep the ErrorReporter crash seam (D2: ConsoleReporter stays the default);
  // additionally emit a structured fatal line through the shared logger instead
  // of an ad-hoc console.error. pino's default stdout destination is synchronous,
  // so the line is flushed before the process exits.
  reportError(err, { phase: 'bootstrap' });
  logger.fatal({ err }, 'fatal bootstrap error');
  process.exit(1);
});
