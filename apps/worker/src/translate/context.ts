import type { TranslateDeps } from '@document-translator/translate';
import { noteOutages } from '../pdf/outage';

// The dependencies of the three translation handlers. The worker sets them once at startup, after the queue exists;
// a handler that runs before that fails loudly instead of working with missing pieces. The PDF bridge takes its engine
// from here too, so this is the one place where an engine that is away is noted for the PDF run that asked.
let current: TranslateDeps | undefined;

export function setTranslateDeps(deps: TranslateDeps | undefined): void {
  current = deps === undefined ? undefined : { ...deps, engine: noteOutages(deps.engine) };
}

export function translateDeps(): TranslateDeps {
  if (current === undefined) throw new Error('the translation handlers were started before setTranslateDeps');
  return current;
}
