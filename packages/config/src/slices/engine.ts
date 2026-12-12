// The translation engine address. Its timeout and retry count live in the deadlines slice, not here.
import { defineSlice } from './slice';

const asHttpUrl = (raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid TRANSLATE_ENGINE_URL: not a valid URL: "${raw}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Invalid TRANSLATE_ENGINE_URL: URL must use http or https: "${raw}"`);
  }
  return raw;
};

const asImageDigest = (raw: string): string => {
  if (!/^sha256:[0-9a-f]{64}$/.test(raw)) {
    throw new Error('Invalid TRANSLATE_ENGINE_IMAGE_DIGEST: expected "sha256:" followed by 64 lower-case hex digits');
  }
  return raw;
};

const asModelsChecksum = (raw: string): string => {
  if (!/^[0-9a-f]{64}$/.test(raw)) {
    throw new Error('Invalid TRANSLATE_ENGINE_MODELS_CHECKSUM: expected 64 lower-case hex digits');
  }
  return raw;
};

// The local values are the pinned ones of this repository: the base image digest of compose/translate-engine.yml and
// the SHA-256 of services/translate-engine/models.lock. engine.spec.ts fails when either file moves and these do not.
export const engineSlice = defineSlice({
  TRANSLATE_ENGINE_URL: {
    comment: 'Base address of the translation engine container',
    parse: asHttpUrl,
    local: 'http://translate-engine:5000',
  },
  TRANSLATE_ENGINE_IMAGE_DIGEST: {
    comment: 'Digest of the translation engine image, as pinned in compose/translate-engine.yml; part of the engine version of every translation',
    parse: asImageDigest,
    local: 'sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2',
  },
  TRANSLATE_ENGINE_MODELS_CHECKSUM: {
    comment: 'SHA-256 of services/translate-engine/models.lock; part of the engine version of every translation',
    parse: asModelsChecksum,
    local: '9a641a160ecdce0333519ff203dfb37bd5d4f6b3c556b19e173a27c2c9bf7bab',
  },
});
