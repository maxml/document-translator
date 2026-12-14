import type { IntakePort } from './intake.port';

/**
 * Where the running API gets its intake port. The composition root calls `intakeHolder.use(port)` once before
 * it starts listening; until then every call answers intake_unavailable (503).
 */
class IntakeHolder {
  private port: IntakePort | undefined;

  use(port: IntakePort | undefined): void {
    this.port = port;
  }

  current(): IntakePort | undefined {
    return this.port;
  }
}

export const intakeHolder = new IntakeHolder();
