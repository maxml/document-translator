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
  receiveUpload: (...args) => current().receiveUpload(...args),
  submit: (...args) => current().submit(...args),
  getOutput: (...args) => current().getOutput(...args),
  listJobs: (...args) => current().listJobs(...args),
  cancelJob: (...args) => current().cancelJob(...args),
};

@Module({
  providers: [{ provide: INTAKE, useValue: delegating }],
  exports: [INTAKE],
})
export class IntakeModule {}
