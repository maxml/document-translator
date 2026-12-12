// A database that is down is not a bad token. An editor that gets 401 "bad token" asks the person for a new token;
// the guard answers 503 for an unexpected failure of the token lookup and keeps 401 for every real refusal.
import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import type { ArgumentsHost, ExecutionContext } from '@nestjs/common';
import { AuthError } from '@document-translator/auth';
import type { Auth } from '@document-translator/auth';
import { describeError } from '@document-translator/shared-types';
import { AuthGuard } from '../auth/auth.guard';
import { ReportingExceptionFilter } from '../common/reporting-exception.filter';
import { ProblemError } from '../problem';

function context(): ExecutionContext {
  const request = { headers: { authorization: 'Bearer dtp_abc' }, method: 'POST', routeOptions: { url: '/mcp' } };
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ removeHeader: () => undefined }) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

const guardWith = (resolveToken: Auth['resolveToken']): AuthGuard =>
  new AuthGuard({ resolveToken } as unknown as Auth, undefined, new Reflector());

describe('the guard when the token lookup itself fails', () => {
  it('answers a problem with the 503 status, not an authentication failure', async () => {
    const guard = guardWith(() => Promise.reject(new Error('Connection terminated unexpectedly')));
    const error = await guard.canActivate(context()).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ProblemError);
    expect(error).not.toBeInstanceOf(AuthError);
    expect(describeError((error as ProblemError).code)?.status).toBe(503);
  });

  it('still answers unauthenticated for an unknown, revoked or expired token', async () => {
    const guard = guardWith(() => Promise.reject(new AuthError('unauthenticated')));
    await expect(guard.canActivate(context())).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('the global filter renders that problem with its own status on every route', () => {
    const sent: { status?: number; body?: string } = {};
    const reply = {
      status(code: number) { sent.status = code; return reply; },
      header() { return reply; },
      send(body: string) { sent.body = body; },
    };
    const host = {
      switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ id: 'req-1' }) }),
    } as unknown as ArgumentsHost;
    new ReportingExceptionFilter().catch(new ProblemError('intake_unavailable', 'retry'), host);
    expect(sent.status).toBe(503);
    expect(JSON.parse(sent.body ?? '{}')).toMatchObject({ code: 'intake_unavailable' });
  });
});
