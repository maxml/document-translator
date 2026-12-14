import { ENGINE_KILL_DELAY_S, engineSlice, llmSlice, readSlice, storageSlice, translateSlice } from '@document-translator/config';
import { startThresholds } from '@document-translator/accepted-translation';
import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import { createEngineAdapter } from '@document-translator/engine';
import { createImproveStep } from '@document-translator/improve';
import type { Gateway } from '@document-translator/llm';
import { createMemo } from '@document-translator/memo';
import type { Queue } from '@document-translator/queue';
import { createFileStore } from '@document-translator/storage';
import type { TranslateDeps } from '@document-translator/translate';

// How often a request that waits for another worker's claim looks at the memo again.
const MEMO_POLL_INTERVAL_MS = 500;

/**
 * The real dependencies of the three translation handlers. The accepted-translation check is left to the package
 * default (the real check) and the formats are used by the handlers themselves. The engine is free of charge, so the
 * ledger cap is only a number: the cap of the model gateway is reused.
 */
export async function buildTranslateDeps(input: {
  db: DbClient;
  queue: Queue;
  deadlines: Deadlines;
  env: Record<string, string | undefined>;
  /** The model gateway; with it the translation gets the improvement step, without it the engine answer stands. */
  gateway?: Gateway | null;
}): Promise<TranslateDeps> {
  const { db, queue, deadlines, env } = input;
  const engine = readSlice(engineSlice, env);
  const storage = readSlice(storageSlice, env);
  const base = deadlines.base;
  const floors = {
    freeSpaceFloorBytes: storage.STORAGE_FREE_FLOOR_BYTES,
    freeSpaceFloorPercent: storage.STORAGE_FREE_FLOOR_PERCENT,
  };

  // The accepted-translation check reads its thresholds from the process, never lazily; a bad value stops the start.
  startThresholds(input.env);

  return {
    db,
    queue,
    memo: createMemo({ db, leaseMs: base.MEMO_CLAIM_LEASE_S * 1000, pollIntervalMs: MEMO_POLL_INTERVAL_MS }),
    engine: createEngineAdapter({
      baseUrl: engine.TRANSLATE_ENGINE_URL,
      imageDigest: engine.TRANSLATE_ENGINE_IMAGE_DIGEST,
      modelsChecksum: engine.TRANSLATE_ENGINE_MODELS_CHECKSUM,
      timeoutMs: base.ENGINE_TIMEOUT_S * 1000,
      startWindowMs: base.ENGINE_BACKOFF_S * 1000,
      // A text is never sent later than the engine needs, at its work limit plus the kill delay, to end it before this call times out.
      latestStartMs: Math.max(0, (base.ENGINE_TIMEOUT_S - base.ENGINE_WORK_LIMIT_S - ENGINE_KILL_DELAY_S) * 1000),
      retries: base.ENGINE_RETRIES,
    }),
    store: await createFileStore({ root: storage.STORAGE_UPLOAD_ROOT, ...floors }),
    resultStore: await createFileStore({ root: storage.STORAGE_RESULT_ROOT, ...floors }),
    deadlines,
    identity: {
      engineId: 'libretranslate',
      imageDigest: engine.TRANSLATE_ENGINE_IMAGE_DIGEST,
      modelVersion: `libretranslate models.lock ${engine.TRANSLATE_ENGINE_MODELS_CHECKSUM}`,
    },
    capMicros: readSlice(llmSlice, env).LLM_JOB_CAP_MICROS,
    lowConfidenceShare: readSlice(translateSlice, env).LOW_CONFIDENCE_SHARE,
    ...(input.gateway
      ? {
          postEngine: createImproveStep({
            gateway: input.gateway,
            db,
            maxTurns: base.TURN_CAP_PER_BLOCK,
            log: (line) => { process.stderr.write(`${JSON.stringify(line)}\n`); },
            // One unit may use its whole turn allowance; each turn is bounded by the gateway's own call timeout.
            runTimeoutMs: Math.floor((base.TURN_CAP_PER_BLOCK * deadlines.modelCallNs) / 1e6),
          }),
        }
      : {}),
  };
}
