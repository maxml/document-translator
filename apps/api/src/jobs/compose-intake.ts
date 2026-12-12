import { loadDeadlines } from '@document-translator/config';
import { createDbClient } from '@document-translator/db';
import { createEngineAdapter } from '@document-translator/engine';
import { createPlans } from '@document-translator/plans';
import { createQueue } from '@document-translator/queue';
import type { HandlerEntry } from '@document-translator/queue';
import { createFileStore } from '@document-translator/storage';
import { intakeHolder } from './intake.holder';
import { createIntakePort } from './real-intake';

// The API only enqueues: these entries make the queue accept the kinds the worker handles; nothing runs here.
const PRODUCED_KINDS = ['prepare', 'unit', 'finalize'] as const;
const producerHandlers: HandlerEntry[] = PRODUCED_KINDS.map((kind) => ({
  id: kind,
  path: `apps/api/producer/${kind}`,
  module: { kind, deadline: 30, handle: async () => undefined },
}));

export interface ComposedIntake {
  close(): Promise<void>;
}

/**
 * Builds the real intake from the environment and puts it in the holder the routes read. Returns null, and leaves
 * the routes answering intake_unavailable, when the storage root or the engine address is not configured.
 */
export async function composeIntake(
  databaseUrl: string,
  env: Record<string, string | undefined> = process.env,
): Promise<ComposedIntake | null> {
  const uploadRoot = env.STORAGE_UPLOAD_ROOT;
  const engineUrl = env.TRANSLATE_ENGINE_URL;
  if (!uploadRoot || !engineUrl) return null;

  const deadlines = loadDeadlines(env);
  const db = createDbClient({ url: databaseUrl, poolSize: 5 });
  const plans = createPlans({ databaseUrl });
  const store = await createFileStore({ root: uploadRoot });
  const queue = createQueue({ db, databaseUrl, handlers: producerHandlers, deadlines });
  await queue.start({ work: false });
  const engine = createEngineAdapter({
    baseUrl: engineUrl,
    imageDigest: env.ENGINE_IMAGE_DIGEST ?? 'unknown',
    modelsChecksum: env.ENGINE_MODELS_CHECKSUM ?? 'unknown',
    timeoutMs: 10_000,
    retries: 1,
  });
  intakeHolder.use(
    createIntakePort({
      db,
      queue,
      store,
      plans,
      deadlines,
      languages: () => engine.languages(AbortSignal.timeout(10_000)),
    }),
  );
  return {
    async close() {
      intakeHolder.use(undefined);
      await queue.stop();
      await plans.close();
      await db.$disconnect();
    },
  };
}
