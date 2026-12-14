'use strict';
// The application of the depth run, on one adapter.
//   node app.js <fastify|express> <port> [shutdown=hooks|force|before] [swagger=yes] [static=no]
// Routes are the same on both adapters. The Fastify-only decorator RouteSchema is applied on both; the Express
// adapter ignores it, which is one of the rows of the run.
require('reflect-metadata');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const common = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ThrottlerModule, ThrottlerGuard } = require('@nestjs/throttler');

const [adapterName, portText, ...flags] = process.argv.slice(2);
const flag = (name) => (flags.find((f) => f.startsWith(`${name}=`)) || '').slice(name.length + 1);
const shutdown = flag('shutdown') || 'hooks';
const stats = { open: 0, closed: 0, generated: 0 };
const streams = new Set();
let inFlightStatus = null;

const fdCount = () => fs.readdirSync('/proc/self/fd').length;
const raw = (res) => res.raw ?? res;

class DepthController {
  small() {
    return { ok: true };
  }

  valid(body) {
    return { name: body.name, nameType: typeof body.name, secret: 'must not reach the client' };
  }

  echo(body) {
    return { received: body === undefined ? 'undefined' : body, hasOwnProto: body !== null && typeof body === 'object' ? Object.prototype.hasOwnProperty.call(body, '__proto__') : null };
  }

  query(request) {
    return { url: request.url };
  }

  octet(request) {
    return { type: typeof request.body };
  }

  stream(request, response, lastEventId) {
    const res = raw(response);
    if (typeof response.hijack === 'function') response.hijack();
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    let id = lastEventId ? Number(lastEventId) : 0;
    const limit = Number(new URL(request.url, 'http://x').searchParams.get('until') || 0);
    stats.open += 1;
    streams.add(res);
    const timer = setInterval(() => {
      id += 1;
      res.write(`id: ${id}\ndata: event ${id}\n\n`);
      if (limit && id >= limit) {
        clearInterval(timer);
        res.end();
      }
    }, 20);
    res.on('close', () => {
      clearInterval(timer);
      streams.delete(res);
      stats.open -= 1;
      stats.closed += 1;
    });
  }

  async slow5() {
    inFlightStatus = 'running';
    await new Promise((resolve) => setTimeout(resolve, 5000));
    inFlightStatus = 'finished';
    return { done: true };
  }

  big() {
    const chunk = Buffer.alloc(64 * 1024, 97);
    let sent = 0;
    const total = 200 * 1024 * 1024;
    const source = new Readable({
      read() {
        if (sent >= total) return this.push(null);
        sent += chunk.length;
        stats.generated = sent;
        return this.push(chunk);
      },
    });
    return new common.StreamableFile(source, { type: 'application/octet-stream' });
  }

  stats() {
    return { ...stats, fds: fdCount(), rss: process.memoryUsage().rss, inFlight: inFlightStatus };
  }

  upload(file) {
    return { size: file.size };
  }
}

function buildApp() {
  const { Controller, Get, Post, Body, Req, Res, Headers, UploadedFile, UseInterceptors, SetMetadata } = common;
  const proto = DepthController.prototype;
  const apply = (name, params, decorators) => {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    params.forEach((decorator, index) => decorator && decorator(proto, name, index));
    decorators.forEach((decorator) => decorator(proto, name, descriptor));
  };
  const FileInterceptor = (adapterName === 'fastify' ? require('@nestjs/platform-fastify') : require('@nestjs/platform-express')).FileInterceptor;
  const schema = adapterName === 'fastify' ? require('@nestjs/platform-fastify').RouteSchema : () => () => undefined;
  apply('small', [], [Get('small')]);
  apply('valid', [Body()], [
    Post('valid'),
    common.HttpCode(200),
    schema({
      body: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
      response: { 200: { type: 'object', properties: { name: { type: 'string' }, nameType: { type: 'string' } } } },
    }),
  ]);
  apply('echo', [Body()], [Post('echo'), common.HttpCode(200)]);
  apply('query', [Req()], [Get('query')]);
  apply('octet', [Req()], [Post('octet'), common.HttpCode(200)]);
  apply('stream', [Req(), Res(), Headers('last-event-id')], [Get('stream')]);
  apply('slow5', [], [Get('slow5')]);
  apply('big', [], [Get('big')]);
  apply('stats', [], [Get('stats')]);
  apply('upload', [UploadedFile()], [Post('upload'), common.HttpCode(200), UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))]);
  Controller('')(DepthController);
  void SetMetadata;

  class Closer {
    beforeApplicationShutdown() {
      if (shutdown === 'before') for (const res of [...streams]) res.end();
    }
  }
  common.Injectable()(Closer);
  class AppModule {}
  common.Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000000 }])],
    controllers: [DepthController],
    providers: [Closer, { provide: require('@nestjs/core').APP_GUARD, useClass: ThrottlerGuard }],
  })(AppModule);
  return AppModule;
}

async function main() {
  const AppModule = buildApp();
  const adapter = adapterName === 'fastify' ? new (require('@nestjs/platform-fastify').FastifyAdapter)() : new (require('@nestjs/platform-express').ExpressAdapter)();
  const app = await NestFactory.create(AppModule, adapter, { logger: flag('swagger') === 'yes' ? ['error'] : false, abortOnError: false, forceCloseConnections: shutdown === 'force' });
  if (flag('swagger') === 'yes') {
    const { SwaggerModule, DocumentBuilder } = require('@nestjs/swagger');
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('probe').build()));
  }
  app.enableShutdownHooks();
  await app.init();
  await app.listen(Number(portText), '127.0.0.1');
  process.send({ type: 'ready', pid: process.pid });
  process.on('message', (message) => {
    if (message.type === 'exit-code-probe') process.send({ type: 'alive' });
  });
}

main().catch((error) => {
  // The message must be delivered before the process exits.
  process.send({ type: 'start-failed', message: String(error.message).split('\n')[0] }, () => process.exit(1));
});
