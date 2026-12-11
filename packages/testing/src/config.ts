import { assertTestRuntime } from './guard';

assertTestRuntime();

// Container start (image pull included) gives up after this long. It must stay strictly
// below the integration `testTimeout` (a unit test pins this), so a stuck start fails the
// test with a clear error instead of hanging into the jest timeout.
export const STARTUP_TIMEOUT_MS = 120_000;

// globalSetup -> workers channel (spec 4.B, section 6). The state FILE path and the run id
// travel by environment variable; the path is a fresh mkdtemp path every run, never a fixed
// name, and a worker refuses a file whose run id differs from RUN_ID_ENV.
export const STATE_FILE_ENV = 'TESTKIT_STATE_FILE';
export const RUN_ID_ENV = 'TESTKIT_RUN_ID';

// Every container the kit starts carries this label with the run id, so the per-run watchdog
// (run-watchdog.js) can remove a killed run's containers by label. Ryuk alone cannot be
// relied on: it is shared machine-wide and prunes only when all its connections are gone.
export const RUN_LABEL = 'testkit.run-id';

// Bounded wait for the one-off HTTP calls to the RabbitMQ management API.
export const MANAGEMENT_TIMEOUT_MS = 15_000;
