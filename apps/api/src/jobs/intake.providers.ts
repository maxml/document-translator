import { Module } from '@nestjs/common';
import { ProblemError } from '../problem';
import { intakeHolder } from './intake.holder';
import type { IntakePort } from './intake.port';

export const INTAKE = Symbol('INTAKE');

// A port that looks the real one up at call time, so the holder can be filled after the module graph is built.
function current(): IntakePort {
  const port = intakeHolder.current();
  if (port === undefined) {
    throw new ProblemError('intake_unavailable', 'No intake service is connected to this API process.');
  }
  return port;
}

const delegating: IntakePort = {
  submit: (...args) => current().submit(...args),
  getStatus: (...args) => current().getStatus(...args),
  getOutput: (...args) => current().getOutput(...args),
  listRecent: (...args) => current().listRecent(...args),
};

@Module({
  providers: [{ provide: INTAKE, useValue: delegating }],
  exports: [INTAKE],
})
export class IntakeModule {}
