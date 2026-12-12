// The translation engine address. Its timeout and retry count live in the deadlines slice, not here.
import { defineSlice } from './slice';

const asHttpUrl = (raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Not a valid URL: "${raw}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`URL must use http or https: "${raw}"`);
  }
  return raw;
};

const asSha256Digest = (raw: string): string => {
  if (!/^sha256:[0-9a-f]{64}$/.test(raw)) throw new Error(`Invalid image digest "${raw}": expected sha256: and 64 lower-case hex digits`);
  return raw;
};

const asSha256Hex = (raw: string): string => {
  if (!/^[0-9a-f]{64}$/.test(raw)) throw new Error(`Invalid checksum "${raw}": expected 64 lower-case hex digits`);
  return raw;
};

export const engineSlice = defineSlice({
  TRANSLATE_ENGINE_IMAGE_DIGEST: {
    comment: 'Digest of the translation engine base image, the one pinned in compose/translate-engine.yml; part of the memo key',
    parse: asSha256Digest,
    local: 'sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2',
  },
  TRANSLATE_ENGINE_MODELS_CHECKSUM: {
    comment: 'SHA-256 of services/translate-engine/models.lock, the sealed list of language model files; part of the memo key',
    parse: asSha256Hex,
    local: '9a641a160ecdce0333519ff203dfb37bd5d4f6b3c556b19e173a27c2c9bf7bab',
  },
  TRANSLATE_ENGINE_URL: {
    comment: 'Base address of the translation engine container',
    parse: asHttpUrl,
    local: 'http://translate-engine:5000',
  },
});
