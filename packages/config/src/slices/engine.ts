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

export const engineSlice = defineSlice({
  TRANSLATE_ENGINE_URL: {
    comment: 'Base address of the translation engine container',
    parse: asHttpUrl,
    local: 'http://translate-engine:5000',
  },
});
