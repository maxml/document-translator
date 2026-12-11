// The coverage canary: the file holds one function the test never calls. The coverage report must list
// `neverCalled` as uncovered; `coverage-canary.mjs` fails when it does not (for example after the
// coverage provider is switched to one that reports the whole file as covered).
export function called(): number {
  return 1;
}

export function neverCalled(): number {
  return 2;
}
