import type { TranslateDeps } from '@document-translator/translate';

// The dependencies of the three translation handlers. The worker sets them once at startup, after the queue exists;
// a handler that runs before that fails loudly instead of working with missing pieces.
let current: TranslateDeps | undefined;

export function setTranslateDeps(deps: TranslateDeps | undefined): void {
  current = deps;
}

export function translateDeps(): TranslateDeps {
  if (current === undefined) throw new Error('the translation handlers were started before setTranslateDeps');
  return current;
}
