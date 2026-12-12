import { engineSlice, loadDeadlines, readSlice, storageSlice } from '@document-translator/config';
import { createDbClient } from '@document-translator/db';
import { createEngineAdapter } from '@document-translator/engine';
import { createPlans } from '@document-translator/plans';
import { createQueue } from '@document-translator/queue';
import type { HandlerEntry } from '@document-translator/queue';
import { createFileStore } from '@document-translator/storage';
import { intakeHolder } from './intake.holder';
import { createIntakePort } from './real-intake';

// The API only enqueues: these entries make the queue accept the kinds the worker handles; nothing runs here.
const PRODUCED_KINDS = ['prepare', 'pdf-run', 'unit', 'finalize'] as const;
const producerHandlers: HandlerEntry[] = PRODUCED_KINDS.map((kind) => ({
  id: kind,
  path: `apps/api/producer/${kind}`,
  module: { kind, deadline: 30, handle: async () => undefined },
}));

export interface ComposedIntake {
  close(): Promise<void>;
}

/**
 * Builds the real intake from the configuration package and puts it in the holder the routes read. Every setting is
 * read through its slice, so a missing or malformed value stops the start with the variable named; there is no
 * fallback and no placeholder. Both file store roots are opened here, before the server listens, so a volume that
 * is not mounted or not writable fails the start instead of the first request.
 */
export async function composeIntake(
  databaseUrl: string,
  env: Record<string, string | undefined> = process.env,
): Promise<ComposedIntake> {
  const storage = readSlice(storageSlice, env);
  const engineSettings = readSlice(engineSlice, env);
  const deadlines = loadDeadlines(env);

  const floors = {
    freeSpaceFloorBytes: storage.STORAGE_FREE_FLOOR_BYTES,
    freeSpaceFloorPercent: storage.STORAGE_FREE_FLOOR_PERCENT,
  };
  const store = await createFileStore({ root: storage.STORAGE_UPLOAD_ROOT, ...floors });
  const resultStore = await createFileStore({ root: storage.STORAGE_RESULT_ROOT, ...floors });

  const db = createDbClient({ url: databaseUrl, poolSize: 5 });
  const plans = createPlans({ databaseUrl });
  const queue = createQueue({ db, databaseUrl, handlers: producerHandlers, deadlines });
  await queue.start({ work: false });
  const engine = createEngineAdapter({
    baseUrl: engineSettings.TRANSLATE_ENGINE_URL,
    imageDigest: engineSettings.TRANSLATE_ENGINE_IMAGE_DIGEST,
    modelsChecksum: engineSettings.TRANSLATE_ENGINE_MODELS_CHECKSUM,
    timeoutMs: 10_000,
    retries: 1,
  });
  intakeHolder.use(
    createIntakePort({
      db,
      queue,
      store,
      resultStore,
      plans,
      deadlines,
      // The intake gets the language list and nothing else of the engine.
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
