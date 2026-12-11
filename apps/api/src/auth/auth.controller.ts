import { Controller, Delete, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { z } from 'zod';

import { AUTH } from '../app.tokens';
import { Auth, AuthError, requireAdministrator } from '@document-translator/auth';
import { Audience, AuthenticatedRequest } from './audience';
import { clearedSessionCookie, COOKIE_NAMES, isSecureHost, readCookie, sessionCookie } from './session-cookies';

const registerBodySchema = z.object({ email: z.string(), password: z.string() });
const sessionBodySchema = z.object({ email: z.string(), password: z.string() });

type AuthReply = {
  header(name: string, value: string): unknown;
  status(code: number): unknown;
};

function parseCredentials(body: unknown, schema: typeof registerBodySchema): { email: string; password: string } {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AuthError('invalid_input');
  }
  return parsed.data;
}

function requestIsSecure(request: AuthenticatedRequest): boolean {
  const host = request.headers.host;
  return isSecureHost(typeof host === 'string' ? host : undefined);
}

@Controller()
export class AuthController {
  constructor(@Inject(AUTH) private readonly auth: Auth) {}

  @Post('auth/register')
  @HttpCode(201)
  async register(@Req() request: AuthenticatedRequest): Promise<{ accountId: string }> {
    const credentials = parseCredentials(request.body, registerBodySchema);
    return this.auth.register(credentials);
  }

  @Post('auth/session')
  @HttpCode(200)
  async createUserSession(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: AuthReply,
  ): Promise<{ accountId: string }> {
    const credentials = parseCredentials(request.body, sessionBodySchema);
    const result = await this.auth.signIn({ ...credentials, audience: 'user', address: request.ip });
    reply.header(
      'set-cookie',
      sessionCookie('user', result.token, result.expiresAt, requestIsSecure(request)),
    );
    return { accountId: result.accountId };
  }

  @Delete('auth/session')
  @HttpCode(204)
  async deleteUserSession(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: AuthReply,
  ): Promise<void> {
    const token = readCookie(request.headers.cookie, COOKIE_NAMES.user);
    if (token !== null) {
      await this.auth.signOut(token);
    }
    reply.header('set-cookie', clearedSessionCookie('user', requestIsSecure(request)));
  }

  @Get('auth/me')
  async me(@Req() request: AuthenticatedRequest): Promise<{ accountId: string }> {
    const principal = request.principal;
    if (!principal) {
      throw new AuthError('unauthenticated');
    }
    return { accountId: principal.accountId };
  }

  @Post('admin/session')
  @HttpCode(200)
  @Audience('admin')
  async createAdminSession(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: AuthReply,
  ): Promise<{ accountId: string }> {
    const credentials = parseCredentials(request.body, sessionBodySchema);
    const result = await this.auth.signIn({ ...credentials, audience: 'admin', address: request.ip });
    reply.header(
      'set-cookie',
      sessionCookie('admin', result.token, result.expiresAt, requestIsSecure(request)),
    );
    return { accountId: result.accountId };
  }

  @Delete('admin/session')
  @HttpCode(204)
  @Audience('admin')
  async deleteAdminSession(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) reply: AuthReply,
  ): Promise<void> {
    const token = readCookie(request.headers.cookie, COOKIE_NAMES.admin);
    if (token !== null) {
      await this.auth.signOut(token);
    }
    reply.header('set-cookie', clearedSessionCookie('admin', requestIsSecure(request)));
  }

  @Get('admin/me')
  @Audience('admin')
  async adminMe(@Req() request: AuthenticatedRequest): Promise<{ accountId: string }> {
    const principal = request.principal;
    await requireAdministrator(principal);
    if (!principal) {
      throw new AuthError('unauthenticated');
    }
    return { accountId: principal.accountId };
  }
}
