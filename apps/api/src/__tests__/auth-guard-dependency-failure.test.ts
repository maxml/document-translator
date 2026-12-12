// A database that is down is not a missing session. The resilience e2e restarted PostgreSQL in the middle of a
// translation and every request answered 401 "Sign in is required" until the database came back: a client that
// believes it is signed out drops its session and shows the sign-in page. The guard answers 503 for an unexpected
// failure of the session lookup, and keeps 401 for every real authentication failure.
import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import type { ArgumentsHost, ExecutionContext } from '@nestjs/common';
import { ReportingExceptionFilter } from '../common/reporting-exception.filter';
import { AuthError } from '@document-translator/auth';
import type { Auth } from '@document-translator/auth';
import { describeError } from '@document-translator/shared-types';
import { AuthGuard } from '../auth/auth.guard';
import { ProblemError } from '../problem';

function context(): ExecutionContext {
  const request = { headers: { cookie: 'dt_user_session=abc' }, method: 'GET', routeOptions: { url: '/jobs/:id' } };
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ removeHeader: () => undefined }) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

const guardWith = (resolvePrincipal: Auth['resolvePrincipal']): AuthGuard =>
  new AuthGuard({ resolvePrincipal } as unknown as Auth, undefined, new Reflector());

describe('the guard when the session lookup itself fails', () => {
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

  it('reaches the client as a 503 problem on a route outside the jobs controller too (global filter)', () => {
    const sent: { status?: number; body?: string } = {};
    const reply = {
      status: (s: number) => ((sent.status = s), reply),
      header: () => reply,
      send: (b: string) => ((sent.body = b), undefined),
    };
    const host = { switchToHttp: () => ({ getResponse: () => reply, getRequest: () => ({ id: 'req-1' }) }) } as unknown as ArgumentsHost;
    new ReportingExceptionFilter().catch(new ProblemError('intake_unavailable'), host);
    expect(sent.status).toBe(503);
    expect(JSON.parse(sent.body as string)).toMatchObject({ status: 503, code: 'intake_unavailable' });
  });

  // resolvePrincipal raises AuthError('unauthenticated') for an unknown token hash (never issued or revoked by sign-out),
  // an expired session, a session of the other audience and a deleted account; 'account_blocked' for a blocked account.
  it.each(['unauthenticated', 'account_blocked'] as const)('keeps the authentication failure %s as it is', async (code) => {
    const guard = guardWith(() => Promise.reject(new AuthError(code)));
    const error = await guard.canActivate(context()).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AuthError);
    expect(error).not.toBeInstanceOf(ProblemError);
    expect((error as AuthError).code).toBe(code);
  });

  it('keeps unauthenticated for a request with no session cookie at all', async () => {
    const guard = guardWith(() => Promise.reject(new AuthError('unauthenticated')));
    const noCookie = context();
    (noCookie.switchToHttp().getRequest() as { headers: Record<string, string> }).headers = {};
    await expect(guard.canActivate(noCookie)).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});
