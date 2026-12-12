// Where the worker finds the PDF engine service and where it serves the translator bridge. The deadlines of a PDF run
// (translator timeout, start-up and per-page allowance) live in the deadlines slice, not here.
import { asPort, defineSlice } from './slice';

const asHttpUrl = (name: string) => (raw: string): string => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid ${name}: not a valid URL: "${raw}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Invalid ${name}: URL must use http or https: "${raw}"`);
  }
  return raw;
};

export const pdfSlice = defineSlice({
  PDF_ENGINE_URL: {
    comment: 'Base address of the PDF engine supervisor, on the internal network of the PDF engine',
    parse: asHttpUrl('PDF_ENGINE_URL'),
    local: 'http://pdf-engine:8090',
  },
  PDF_BRIDGE_HOST: {
    comment:
      'Address the worker listens on for the PDF engine translator calls; it must be the worker address on the internal network of the PDF engine, never 0.0.0.0',
    parse: (raw) => {
      if (raw.trim() === '' || raw === '0.0.0.0' || raw === '::') {
        throw new Error(`Invalid PDF_BRIDGE_HOST "${raw}": name one address, not every address`);
      }
      return raw;
    },
    // Loopback outside the compose stack, so a worker started by hand serves the bridge to nobody but itself; the
    // worker service of compose/worker.yml sets its address on the engine's internal network.
    local: '127.0.0.1',
  },
  PDF_BRIDGE_PORT: {
    comment: 'TCP port of the translator bridge the worker serves to the PDF engine (integer from 1 to 65535)',
    parse: asPort,
    local: '8091',
  },
});
