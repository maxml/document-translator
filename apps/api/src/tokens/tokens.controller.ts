import { Controller, Delete, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { AuthError } from '@document-translator/auth';
import type { Auth } from '@document-translator/auth';
import { AUTH } from '../app.tokens';
import type { AuthenticatedRequest } from '../auth/audience';

const createBody = z.object({ name: z.string() });

/** The smallest way to get a token without the web interface: sign in with a session, then create one here. */
@Controller('tokens')
export class TokensController {
  constructor(@Inject(AUTH) private readonly auth: Auth) {}

  // Token management needs a session of the owning account: a token cannot create, list or revoke tokens.
  private owner(request: AuthenticatedRequest): string {
    const accountId = request.principal?.accountId;
    if (!accountId || request.credential !== 'session') throw new AuthError('unauthenticated');
    return accountId;
  }

  /** The plaintext is in this response and never again. */
  @Post()
  @HttpCode(201)
  async create(@Req() request: AuthenticatedRequest) {
    const accountId = this.owner(request);
    const parsed = createBody.safeParse(request.body);
    if (!parsed.success) throw new AuthError('invalid_input');
    const created = await this.auth.createToken(accountId, { name: parsed.data.name });
    return { id: created.id, token: created.token, prefix: created.prefix, expires_at: created.expiresAt.toISOString() };
  }

  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    const tokens = await this.auth.listTokens(this.owner(request));
    return {
      tokens: tokens.map((t) => ({
        id: t.id,
        name: t.name,
        prefix: t.prefix,
        created_at: t.createdAt.toISOString(),
        expires_at: t.expiresAt.toISOString(),
        revoked: t.revokedAt !== null,
      })),
    };
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(@Req() request: AuthenticatedRequest, @Param('id') id: string): Promise<void> {
    await this.auth.revokeToken(this.owner(request), id);
  }
}
