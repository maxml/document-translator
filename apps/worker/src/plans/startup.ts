import { loadDeadlines } from '@document-translator/config';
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
