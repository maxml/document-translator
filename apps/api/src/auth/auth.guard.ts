import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthError, requireAdministrator } from '@document-translator/auth';
import type { Auth, Principal } from '@document-translator/auth';
import { AUTH, AUTH_ORIGINS } from '../app.tokens';
import { AUDIENCE_KEY } from './audience';
import type { AuthenticatedRequest } from './audience';
import { ProblemError } from '../problem';
import { COOKIE_NAMES, readCookie } from './session-cookies';

export const PUBLIC_ROUTES: readonly string[] = [
  'GET /healthz',
  'GET /healthz/live',
  'GET /healthz/ready',
  'POST /auth/register',
  'POST /auth/session',
  'POST /admin/session',
];

const CORS_RESPONSE_HEADERS = [
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-expose-headers',
] as const;

type GuardedRequest = AuthenticatedRequest & { method: string; routeOptions?: { url?: string } };
type AudienceName = 'user' | 'admin';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(AUTH_ORIGINS) private readonly origins: { user: string; admin: string } | undefined,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<GuardedRequest>();
    const audience = this.audienceOf(context);
    const cookie = readCookie(request.headers.cookie, COOKIE_NAMES[audience]);
    const origin = request.headers.origin;

    // A session cookie presented from any origin but the audience's own is a cross-application request.
    if (cookie !== null && origin !== undefined) {
      const configured = this.origins?.[audience];
      if (typeof origin !== 'string' || configured === undefined || origin !== configured) {
        const response = http.getResponse<{ removeHeader(name: string): unknown }>();
        for (const name of CORS_RESPONSE_HEADERS) response.removeHeader(name);
        throw new AuthError('origin_not_allowed');
      }
    }

    // An unreadable route pattern is never public.
    const pattern = request.routeOptions?.url;
    if (typeof pattern === 'string' && PUBLIC_ROUTES.includes(`${request.method} ${pattern}`)) return true;

    request.principal = await this.resolve(cookie, audience);
    return true;
  }

  private audienceOf(context: ExecutionContext): AudienceName {
    const declared = this.reflector.getAllAndOverride<unknown>(AUDIENCE_KEY, [context.getHandler(), context.getClass()]);
    return declared === 'admin' ? 'admin' : 'user';
  }

  private async resolve(token: string | null, audience: AudienceName): Promise<Principal> {
    try {
      const principal = await this.auth.resolvePrincipal(token, audience);
      if (audience === 'admin') await requireAdministrator(principal);
      return principal;
    } catch (error: unknown) {
      if (error instanceof AuthError) throw error;
      // An unexpected failure of the lookup (for example the database is down) is not a missing session: answering 401
      // would tell a signed-in client to sign in again. The request is refused with 503 and the client retries.
      throw new ProblemError('intake_unavailable', 'The session could not be checked because a service this API depends on did not answer.');
    }
  }
}
