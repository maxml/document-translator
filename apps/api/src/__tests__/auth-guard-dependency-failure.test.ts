// A database that is down is not a missing session. The resilience e2e restarted PostgreSQL in the middle of a
// translation and every request answered 401 "Sign in is required" until the database came back: a client that
// believes it is signed out drops its session and shows the sign-in page. The guard answers 503 for an unexpected
// failure of the session lookup, and keeps 401 for every real authentication failure.
import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { AuthError } from '@document-translator/auth';
import type { Auth } from '@document-translator/auth';
import { describeError } from '@document-translator/shared-types';
import { AuthGuard } from '../auth/auth.guard';
import { ProblemError } from '../problem';

function context(): ExecutionContext {
  const request = { headers: { cookie: 'dt_user_session=abc' }, method: 'GET', routeOptions: { url: '/jobs/:id' } };
  return {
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

  it('still answers unauthenticated for a session that is missing or expired', async () => {
    const guard = guardWith(() => Promise.reject(new AuthError('unauthenticated')));
    await expect(guard.canActivate(context())).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});
