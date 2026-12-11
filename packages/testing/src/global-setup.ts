import { assertTestRuntime } from './guard';
import { startRun } from './run-containers';

assertTestRuntime();

// Jest globalSetup for packages/testing's own integration tests: Postgres once
// per run.
export default async function globalSetup(): Promise<void> {
  await startRun({ postgres: true });
}
