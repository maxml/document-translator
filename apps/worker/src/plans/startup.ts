import { databaseSlice, loadDeadlines, readSlice } from '@document-translator/config';
import { assertPlansWithinCeilings, createPlans } from '@document-translator/plans';

export const order = 100;

export async function startup(options: {
  databaseUrl: string;
  env?: Record<string, string | undefined>;
}): Promise<void> {
  const env = options.env ?? process.env;
  const plans = createPlans({ databaseUrl: options.databaseUrl });
  try {
    const all = await plans.allPlans();
    const { base } = loadDeadlines(env);
    assertPlansWithinCeilings(all, {
      pageCeiling: base.PAGE_CEILING,
      textFileCeilingBytes: base.TEXT_FILE_CEILING_BYTES,
    });
  } finally {
    await plans.close();
  }
}

function appDatabaseUrl(env: Record<string, string | undefined>): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const c = readSlice(databaseSlice, env);
  const user = encodeURIComponent(c.APP_DB_USER);
  const password = encodeURIComponent(c.APP_DB_PASSWORD);
  return `postgresql://${user}:${password}@${c.DB_HOST}:${c.DB_PORT}/${encodeURIComponent(c.POSTGRES_DB)}`;
}

/** Entry point the worker calls for every start-up hook: no arguments, configuration comes from the environment. */
export async function run(): Promise<void> {
  await startup({ databaseUrl: appDatabaseUrl(process.env) });
}
