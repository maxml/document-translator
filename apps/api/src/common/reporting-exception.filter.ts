import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { reportError } from '../error-reporter';
import { ProblemError, ProblemFilter } from '../problem';

@Catch()
export class ReportingExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse();

    // A problem named in the catalogue (the guard raises one when the session lookup cannot run) keeps its status and
    // its problem+json body on every route, not only on the jobs routes that carry the problem filter.
    if (exception instanceof ProblemError) {
      new ProblemFilter().catch(exception, host);
      return;
    }

    if (exception instanceof HttpException) {
      response.status(exception.getStatus()).send(exception.getResponse());
      return;
    }

    reportError(exception);
    // Do not leak the raw error text (SQL/driver/config detail) to the client;
    // the exception is already reported for operators. Unhandled = 500 = generic.
    response.status(500).send({ message: 'Internal server error' });
  }
}
