'use strict';
// One NestJS application on one adapter in one profile, started as a child process of run.js.
//   node server.js <adapter: fastify|express|node> <profile> <port>
// Profiles:
//   framework    the adapter's own upload interceptor with a 25 MiB file size limit, nothing else
//   enforced     framework + the three parts of the enforcement code (declared length, byte counter, timeouts)
//   no-declared  enforced without the declared length check
//   no-counter   enforced without the byte counter that cuts the body
//   no-timeouts  enforced without the header and request timeouts
//   product      fastify only: the upload path of apps/api (multipart plugin with fileSize and files limits,
//                the declared length check of the jobs controller, a ceiling stream), Node default timeouts
// Messages to the parent over IPC: ready, conn (one per closed socket), rss, names.
require('reflect-metadata');
const http = require('node:http');
const common = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const [adapterName, profile, portText] = process.argv.slice(2);
const port = Number(portText);
const CAP = 25 * 1024 * 1024;
const FRAMING = 4096;
const GRACE_MS = 3000;
const SLOTS = 4;

const parts = {
  declared: ['enforced', 'no-counter', 'no-timeouts'].includes(profile),
  counter: ['enforced', 'no-declared', 'no-timeouts'].includes(profile),
  timeouts: ['enforced', 'no-declared', 'no-counter'].includes(profile),
};

const rawOf = (value) => value.raw ?? value;

// The slot guard runs before the interceptor, so a refused request is answered before its body is parsed.
function makeSlotGuard() {
  let active = 0;
  class SlotGuard {
    canActivate(context) {
      const response = rawOf(context.switchToHttp().getResponse());
      if (active >= SLOTS) throw new common.ServiceUnavailableException('no free upload slot');
      active += 1;
      response.once('close', () => {
        active -= 1;
      });
      return true;
    }
  }
  common.Injectable()(SlotGuard);
  return SlotGuard;
}

function nameView(name) {
  return { name, codepoints: [...String(name ?? '')].map((c) => c.codePointAt(0).toString(16)) };
}

function decorate(Controller, methodName, paramDecorators, methodDecorators) {
  const proto = Controller.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, methodName);
  paramDecorators.forEach((decorator, index) => decorator && decorator(proto, methodName, index));
  methodDecorators.forEach((decorator) => decorator(proto, methodName, descriptor));
}

function interceptorFor(name) {
  const pkg = { fastify: '@nestjs/platform-fastify', express: '@nestjs/platform-express', node: '@nestjs/platform-node' }[name];
  return require(pkg).FileInterceptor;
}

function buildModule() {
  const SlotGuard = makeSlotGuard();
  class UploadController {
    upload(file) {
      return { ok: true, size: file ? file.size : null, ...nameView(file ? file.originalname : null) };
    }

    async productUpload(request) {
      const declared = Number(request.headers['content-length']);
      if (Number.isFinite(declared) && declared > CAP) throw new common.PayloadTooLargeException('declared length');
      const part = await request.file();
      if (part === undefined) throw new common.BadRequestException('no file');
      let seen = 0;
      const { Transform } = require('node:stream');
      const limited = part.file.pipe(
        new Transform({
          transform(chunk, _enc, done) {
            seen += chunk.length;
            if (seen > CAP) return done(new common.PayloadTooLargeException('ceiling'));
            return done(null, chunk);
          },
          flush(done) {
            if (part.file.truncated === true) return done(new common.PayloadTooLargeException('truncated'));
            return done();
          },
        }),
      );
      part.file.on('error', (error) => limited.destroy(error));
      let total = 0;
      try {
        for await (const chunk of limited) total += chunk.length;
      } finally {
        part.file.resume();
      }
      return { ok: true, size: total, ...nameView(part.filename) };
    }

    ping() {
      return { ok: true };
    }
  }
  const { Controller, Post, Get, Req, UploadedFile, UseInterceptors, UseGuards } = common;
  if (profile === 'product') {
    decorate(UploadController, 'productUpload', [Req()], [Post('upload'), UseGuards(SlotGuard)]);
  } else {
    decorate(
      UploadController,
      'upload',
      [UploadedFile()],
      [Post('upload'), UseGuards(SlotGuard), UseInterceptors(interceptorFor(adapterName)('file', { limits: { fileSize: CAP, files: 1 } }))],
    );
  }
  decorate(UploadController, 'ping', [], [Get('ping')]);
  Controller('')(UploadController);
  class AppModule {}
  common.Module({ controllers: [UploadController] })(AppModule);
  return AppModule;
}

// Refuses a request before the framework sees it. The answer is written, the body is not read, and the socket is
// destroyed after a grace period so that a client that is still sending has time to read the answer.
function refuse(request, response) {
  if (response.headersSent) return;
  response.writeHead(413, { 'content-type': 'text/plain', 'content-length': '3' });
  response.end('413');
  // The http server resumes the socket to throw away an unread body once the answer is out; stop that, or the
  // whole body is read after the answer.
  request.socket.pause();
  request.socket.resume = () => request.socket;
  setTimeout(() => request.socket.destroy(), GRACE_MS).unref();
}

function wrapRequestListener(server) {
  const listeners = server.listeners('request');
  if (listeners.length === 0) throw new Error('the adapter registered no request listener');
  server.removeAllListeners('request');
  server.on('request', (request, response) => {
    if (request.method === 'POST') {
      if (parts.declared) {
        const declared = Number(request.headers['content-length']);
        if (Number.isFinite(declared) && declared > CAP + FRAMING) return refuse(request, response);
      }
      if (parts.counter) {
        // Counts bytes at the socket, beside the http parser's own reader, so the request body is not consumed
        // here. A listener on the request itself would start the body flowing before the framework reads it.
        const socket = request.socket;
        const startedAt = socket.bytesRead;
        const count = () => {
          if (socket.bytesRead - startedAt > CAP + FRAMING) {
            socket.off('data', count);
            refuse(request, response);
          }
        };
        socket.on('data', count);
        response.once('close', () => socket.off('data', count));
      }
    }
    for (const listener of listeners) listener.call(server, request, response);
    return undefined;
  });
}

async function main() {
  const AppModule = buildModule();
  let adapter;
  if (adapterName === 'fastify') {
    const { FastifyAdapter } = require('@nestjs/platform-fastify');
    adapter = new FastifyAdapter();
  } else if (adapterName === 'express') {
    const { ExpressAdapter } = require('@nestjs/platform-express');
    adapter = new ExpressAdapter();
  } else {
    const { NodeAdapter } = require('@nestjs/platform-node');
    adapter = new NodeAdapter();
  }
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  if (profile === 'product') {
    await app.register(require('@fastify/multipart'), { limits: { fileSize: CAP, files: 1 } });
  }
  await app.init();
  if (adapterName === 'fastify') await app.getHttpAdapter().getInstance().ready();
  const server = app.getHttpServer();
  if (parts.declared || parts.counter) wrapRequestListener(server);
  if (parts.timeouts) {
    server.headersTimeout = 5000;
    server.requestTimeout = 20000;
    server.connectionsCheckingInterval = 1000;
  }
  let peak = 0;
  setInterval(() => {
    peak = Math.max(peak, process.memoryUsage().rss);
  }, 25).unref();
  server.on('connection', (socket) => {
    const opened = process.hrtime.bigint();
    socket.on('close', () => {
      process.send({ type: 'conn', bytesRead: socket.bytesRead, seconds: Number(process.hrtime.bigint() - opened) / 1e9 });
    });
  });
  process.on('message', (message) => {
    if (message.type === 'rss-reset') peak = process.memoryUsage().rss;
    if (message.type === 'rss-get') process.send({ type: 'rss', peak });
    if (message.type === 'settings') {
      process.send({
        type: 'settings',
        headersTimeout: server.headersTimeout,
        requestTimeout: server.requestTimeout,
        connectionsCheckingInterval: server.connectionsCheckingInterval,
        keepAliveTimeout: server.keepAliveTimeout,
      });
    }
  });
  await app.listen(port, '127.0.0.1');
  process.send({ type: 'ready' });
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  // A refused request leaves a framework handler waiting on a body that is never read; its socket is destroyed.
  if (!/aborted|socket|premature|Unexpected end|Request closed/i.test(String(error && error.message))) {
    process.stderr.write(`uncaught: ${error && error.stack}\n`);
  }
});
void http;
