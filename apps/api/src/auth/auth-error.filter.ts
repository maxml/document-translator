import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';

import { AuthError } from '@document-translator/auth';
import { AUTH_ERROR_STATUS, authErrorMessage } from '@document-translator/shared-types';

@Catch(AuthError)
export class AuthErrorFilter implements ExceptionFilter {
  catch(exception: AuthError, host: ArgumentsHost): void {
    const code = exception.code;
    const response = host.switchToHttp().getResponse<{
      header(name: string, value: string): unknown;
      status(statusCode: number): { send(body: { code: AuthError['code']; message: string }): unknown };
    }>();
    if (code === 'rate_limited' && exception.retryAfterSeconds !== undefined) {
      response.header('Retry-After', String(exception.retryAfterSeconds));
    }
    // A 401 names the scheme the caller can send (RFC 9110), so an MCP client knows to present a bearer token.
    if (AUTH_ERROR_STATUS[code].status === 401) response.header('WWW-Authenticate', 'Bearer');
    response.status(AUTH_ERROR_STATUS[code].status).send({ code, message: authErrorMessage(code) });
  }
}
