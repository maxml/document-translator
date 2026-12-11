// The coverage canary: the file holds one function the test never calls. The coverage report must list
// `neverCalled` as uncovered; `coverage-canary.mjs` fails when it does not (for example after the
// coverage provider is switched to one that reports the whole file as covered).
//
// The file also pins the provider. Only istanbul honours the ignore hint below, so under istanbul the
// report holds one function named `neverCalled` (the module-level one, never called). Under any other
// provider the hint is not read: the report then also holds the inner `neverCalled`, which comes first
// and is called, and the canary's verdict (first `neverCalled` must have count 0) turns red.

import { assertTestRuntime } from '../guard';

// Like every module of this package, the canary refuses to load outside a test run.
assertTestRuntime();

/* istanbul ignore next */
function hiddenFromIstanbul(): number {
  function neverCalled(): number {
    return 1;
  }
  return neverCalled();
}

export function called(): number {
  hiddenFromIstanbul();
  return 1;
}

export function neverCalled(): number {
  return 2;
}
