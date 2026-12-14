// A minimal API with the same MCP wiring as apps/api: @nestjs/mcp on the Fastify adapter, the three tools, a global
// default-deny guard that resolves a bearer personal access token on every request, and a filter that answers a
// refusal with its status and a WWW-Authenticate: Bearer challenge on 401. What differs from the product: the account
// store is in memory (the product reads a database on every call) and the tools return the caller's identity instead
// of calling the intake port. The guard, the filter and the status table repeat the product's code line for line in
// meaning; see README.md for the list of what is copied from where.
import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Catch, Inject, Injectable, Module, type CanActivate, type ExceptionFilter, type ArgumentsHost, type ExecutionContext } from '@nestjs/common';
import { APP_GUARD, APP_FILTER, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { McpModule, Tool, type McpContext } from '@nestjs/mcp';
import { localhostAllowedOrigins } from '@modelcontextprotocol/server';
import { z } from 'zod';

type Code = 'unauthenticated' | 'account_blocked';
const STATUS: Record<Code, number> = { unauthenticated: 401, account_blocked: 403 }; // packages/shared-types AUTH_ERROR_STATUS

class AuthError extends Error {
  constructor(readonly code: Code) { super(code); }
}

const TOKEN_PREFIX = 'dtp_';
const hash = (token: string): string => createHash('sha256').update(token).digest('hex');

interface Row { accountId: string; revoked: boolean; expiresAt: number }
const tokens = new Map<string, Row>();
const blocked = new Set<string>();

// Same order of checks as Auth.resolveToken in packages/auth/src/auth.ts.
function resolveToken(token: string | null): { accountId: string } {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX)) throw new AuthError('unauthenticated');
  const row = tokens.get(hash(token));
  if (row === undefined || row.revoked || Date.now() >= row.expiresAt) throw new AuthError('unauthenticated');
  if (blocked.has(row.accountId)) throw new AuthError('account_blocked');
  return { accountId: row.accountId };
}

function bearerTokenOf(header: string | string[] | undefined): string | null { // apps/api/src/auth/auth.guard.ts
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string') return null;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(value.trim());
  return match === null ? null : match[1]!;
}

@Injectable()
class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType<string>() !== 'http') return true;
    const request = context.switchToHttp().getRequest<any>();
    request.principal = resolveToken(bearerTokenOf(request.headers.authorization));
    return true;
  }
}

@Catch(AuthError)
class AuthErrorFilter implements ExceptionFilter {
  catch(exception: AuthError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<any>();
    if (STATUS[exception.code] === 401) response.header('WWW-Authenticate', 'Bearer');
    response.status(STATUS[exception.code]).send({ code: exception.code });
  }
}

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
const who = (ctx: McpContext<any>) => {
  const accountId = ctx.request?.principal?.accountId;
  if (!accountId) throw new AuthError('unauthenticated');
  return accountId as string;
};

@Injectable()
class Tools {
  @Tool({ name: 'translate_document', description: 'Start a translation (probe stand-in: returns the caller).', inputSchema: z.object({ target_language: z.string(), text: z.string().optional() }) })
  async translate(input: { target_language: string }, ctx: McpContext<any>) { return text({ account: who(ctx), state: 'queued', target: input.target_language }); }

  @Tool({ name: 'get_translation', description: 'Status of a translation (probe stand-in).', inputSchema: z.object({ job_id: z.string() }) })
  async get(input: { job_id: string }, ctx: McpContext<any>) { return text({ account: who(ctx), job: input.job_id }); }

  @Tool({ name: 'list_translations', description: 'Recent translations (probe stand-in).', inputSchema: z.object({ limit: z.number().optional() }) })
  async list(_input: unknown, ctx: McpContext<any>) { return text({ account: who(ctx), translations: [] }); }
}

@Module({
  imports: [McpModule.forRoot({ name: 'document-translator', version: '1.0.0', http: { allowedOrigins: [...localhostAllowedOrigins()] } })],
  providers: [Tools, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_FILTER, useClass: AuthErrorFilter }],
})
class AppModule {}

async function main(): Promise<void> {
  const stateFile = process.argv[2]!;
  const issued: Record<string, string> = {};
  for (const name of ['alice', 'bob', 'carol']) {
    const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
    tokens.set(hash(token), { accountId: `acct-${name}`, revoked: false, expiresAt: Date.now() + 3600_000 });
    issued[name] = token;
  }
  blocked.add('acct-carol'); // carol's token is valid, her account is blocked
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
  await app.listen(0, '127.0.0.1');
  const port = new URL(await app.getUrl()).port;
  writeFileSync(stateFile, JSON.stringify({ port: Number(port), tokens: issued }));
  process.stdout.write(`server up\n`);
}
main().catch((error) => { process.stderr.write(`${error?.stack ?? error}\n`); process.exit(1); });
