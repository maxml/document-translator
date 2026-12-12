import { Inject, Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthError, requireAdministrator } from '@document-translator/auth';
import type { Auth, Principal } from '@document-translator/auth';
import { AUTH, AUTH_ORIGINS } from '../app.tokens';
import { AUDIENCE_KEY } from './audience';
import type { AuthenticatedRequest } from './audience';
import { reportError } from '../error-reporter';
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

/** The token of an `Authorization: Bearer <token>` header, or null when the header is absent or of another scheme. */
export function bearerTokenOf(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string') return null;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(value.trim());
  return match === null ? null : match[1]!;
}

type GuardedRequest =AuthenticatedRequest & { method: string; routeOptions?: { url?: string } };
type AudienceName = 'user' | 'admin';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(AUTH_ORIGINS) private readonly origins: { user: string; admin: string } | undefined,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // A tool call inside the MCP endpoint is not a request of its own: the endpoint's request was guarded already.
    if (context.getType<string>() !== 'http') return true;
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

    // A bearer token is a second credential for the user audience, resolved by the same guard so a blocked account
    // is refused here exactly as with a session. It is not accepted for the administrator audience.
    const bearer = audience === 'user' ? bearerTokenOf(request.headers.authorization) : null;
    if (bearer !== null) {
      request.principal = await this.resolveBearer(bearer);
      request.credential = 'token';
      return true;
    }
    request.principal = await this.resolve(cookie, audience);
    request.credential = 'session';
    return true;
  }

  private async resolveBearer(token: string): Promise<Principal> {
    try {
      return await this.auth.resolveToken(token);
    } catch (error: unknown) {
      if (error instanceof AuthError) throw error;
      // The original error is reported (scrubbed) for operators: a bug here must not hide behind the 503.
      reportError(error);
      // A database failure is never read as permission, and never as a bad token either: an editor that gets 401 asks the
      // person for a new token. The call is refused with 503 and repeated.
      throw new ProblemError('intake_unavailable', 'The token could not be checked because a service this API depends on did not answer.');
    }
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
