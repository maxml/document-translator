'use strict';
// The same MCP server behind a bearer token guard on one NestJS adapter.
//   node server.js <fastify|express|node> <port>
// The server module is the shape of apps/api/src/mcp: the official @nestjs/mcp module, one tool class, and a global
// guard that resolves `Authorization: Bearer <token>` to an account on every request and refuses with 401 and a
// `WWW-Authenticate: Bearer` challenge. The account table is in memory here (the product reads it from its database).
require('reflect-metadata');
const common = require('@nestjs/common');
const { APP_GUARD, NestFactory } = require('@nestjs/core');
const { McpModule, Tool } = require('@nestjs/mcp');
const { localhostAllowedOrigins } = require('@modelcontextprotocol/server');
const { z } = require('zod');

const [adapterName, portText] = process.argv.slice(2);

const ACCOUNTS = {
  'tok-alice': { accountId: 'account-alice', blocked: false },
  'tok-bob': { accountId: 'account-bob', blocked: false },
  'tok-carol': { accountId: 'account-carol', blocked: true },
};

class TokenGuard {
  canActivate(context) {
    if (context.getType() !== 'http') return true;
    const http = context.switchToHttp();
    const request = http.getRequest();
    const response = http.getResponse();
    const raw = response.raw ?? response;
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer[ \t]+(\S+)$/i.exec(header.trim()) : null;
    const account = match ? ACCOUNTS[match[1]] : undefined;
    if (!account || account.blocked) {
      raw.setHeader('WWW-Authenticate', 'Bearer');
      throw new common.UnauthorizedException('unauthenticated');
    }
    request.principal = { accountId: account.accountId };
    return true;
  }
}
common.Injectable()(TokenGuard);

class ProbeTools {
  whoami(input, ctx) {
    const accountId = ctx.request && ctx.request.principal ? ctx.request.principal.accountId : null;
    return { content: [{ type: 'text', text: JSON.stringify({ account: accountId, echo: input.word }) }] };
  }
}
Tool({
  name: 'whoami',
  description: 'Returns the account of the token that made the call and the word it was given.',
  inputSchema: z.object({ word: z.string().max(20) }),
})(ProbeTools.prototype, 'whoami', Object.getOwnPropertyDescriptor(ProbeTools.prototype, 'whoami'));
common.Injectable()(ProbeTools);

class AppModule {}
common.Module({
  imports: [
    McpModule.forRoot({
      name: 'probe-mcp',
      version: '1.0.0',
      http: { allowedOrigins: localhostAllowedOrigins() },
    }),
  ],
  providers: [ProbeTools, { provide: APP_GUARD, useClass: TokenGuard }],
})(AppModule);

async function main() {
  let adapter;
  if (adapterName === 'fastify') adapter = new (require('@nestjs/platform-fastify').FastifyAdapter)();
  else if (adapterName === 'express') adapter = new (require('@nestjs/platform-express').ExpressAdapter)();
  else adapter = new (require('@nestjs/platform-node').NodeAdapter)();
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  await app.init();
  if (adapterName === 'fastify') await app.getHttpAdapter().getInstance().ready();
  await app.listen(Number(portText), '127.0.0.1');
  process.send({ type: 'ready' });
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});
