import { loadDeadlines, resolveDatabaseUrl } from '@document-translator/config';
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

/** Entry point the worker calls for every start-up hook: no arguments, configuration comes from the environment. */
export async function run(): Promise<void> {
  await startup({ databaseUrl: resolveDatabaseUrl(process.env) });
}
