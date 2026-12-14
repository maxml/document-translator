import { assertTestRuntime } from './guard';
import { startRun } from './run-containers';

assertTestRuntime();

// Jest globalSetup for consumers that need only Postgres (apps/api): one container per run.
export default async function globalSetupPostgres(): Promise<void> {
  await startRun({ postgres: true });
}
