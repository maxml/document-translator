import {
  postgresIsolationScenario,
  rabbitIsolationScenario,
} from './test-support/isolation';

// criterion 9 (fix round 1, F3). Both clients of each pair run concurrently INSIDE this one
// file (in-process barrier, test-support/barrier.ts), so the result does not depend on how
// Jest assigns files to workers, on --maxWorkers, or on what else is in the run.
describe('postgres isolation', () => {
  postgresIsolationScenario();
});

describe('rabbitmq isolation', () => {
  rabbitIsolationScenario();
});
