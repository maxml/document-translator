import { assertTestRuntime } from './guard';
import { startRun } from './run-containers';

assertTestRuntime();

// Jest globalSetup for packages/testing's own integration tests: Postgres and RabbitMQ once
// per run (Redis is per call).
export default async function globalSetup(): Promise<void> {
  await startRun({ postgres: true, rabbit: true });
}
