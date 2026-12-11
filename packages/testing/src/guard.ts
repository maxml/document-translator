// The runtime layer of the reachability guard (spec 4.A layer 3). Every other module of
// this package calls assertTestRuntime() at load, before it exports anything.
//
// This is an allow-list: only the exact string "test" passes. Unset, "production", "prod",
// "staging", "development", "Test" and " test" all fail closed. This module itself exports
// only predicates, so it may be loaded anywhere without leaking anything.

export function isTestRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === 'test';
}

export function assertTestRuntime(env: NodeJS.ProcessEnv = process.env): void {
  if (!isTestRuntime(env)) {
    throw new Error(
      '@document-translator/testing is test-only: NODE_ENV must be exactly "test" to load it. ' +
        'It must never be imported by code that is built, bundled or started in production.',
    );
  }
  // Ryuk (the Testcontainers reaper) is what removes containers after a killed run. There
  // is no supported way to run this package without it (any value, even empty, is refused).
  if (env.TESTCONTAINERS_RYUK_DISABLED !== undefined) {
    throw new Error(
      '@document-translator/testing: TESTCONTAINERS_RYUK_DISABLED must not be set; Ryuk reaps ' +
        'the containers of a killed run.',
    );
  }
}
