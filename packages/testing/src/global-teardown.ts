import { assertTestRuntime } from './guard';
import { stopRun } from './run-containers';

assertTestRuntime();

// Jest globalTeardown: stop the per-run containers and delete the run-state directory.
export default async function globalTeardown(): Promise<void> {
  await stopRun();
}
