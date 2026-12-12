import { createIntake, type Intake, type IntakeDeps } from '@document-translator/intake';
import { ProblemError } from '../problem';
import type { IntakePort } from './intake.port';

const NOT_PROVIDED = 'The intake package does not provide this operation yet.';

/**
 * The real intake behind the API's port. `submit` is the one function both doors call (`intakeFile` of the intake
 * package); its refusals are thrown as they are and the problem filter renders each by its own code. The read side
 * (output, list, cancel) is not part of the intake package yet and answers intake_unavailable until it is.
 */
export function createRealIntakePort(intake: Intake): IntakePort {
  return {
    async submit(account, request) {
      const job = await intake.intakeFile(account, {
        stream: request.stream,
        declaredName: request.declaredName,
        declaredType: request.declaredType,
        targetLanguage: request.targetLanguage,
        sourceLanguage: request.sourceLanguage,
        idempotencyKey: request.idempotencyKey,
      });
      return { jobId: job.jobId, created: job.created };
    },
    async getOutput() {
      throw new ProblemError('intake_unavailable', NOT_PROVIDED);
    },
    async listJobs() {
      throw new ProblemError('intake_unavailable', NOT_PROVIDED);
    },
    async cancelJob() {
      throw new ProblemError('intake_unavailable', NOT_PROVIDED);
    },
  };
}

/** Builds the port from the dependencies of the intake package. */
export function createIntakePort(deps: IntakeDeps): IntakePort {
  return createRealIntakePort(createIntake(deps));
}
