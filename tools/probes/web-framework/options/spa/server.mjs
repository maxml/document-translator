// The single-page option: the API serves the built page. The protected path is checked here, before the file is sent.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { hasSession, registerApi } from '../shared-api.mjs';

const dist = path.resolve(process.argv[2]);
const port = Number(process.argv[3]);
const app = Fastify();
registerApi(app);

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
const index = readFileSync(path.join(dist, 'index.html'));

app.get('/assets/*', async (request, reply) => {
  const file = path.join(dist, request.url.split('?')[0]);
  if (!file.startsWith(dist) || !existsSync(file)) return reply.code(404).send('not found');
  return reply.type(types[path.extname(file)] ?? 'application/octet-stream').send(readFileSync(file));
});

app.get('/jobs/*', async (request, reply) => {
  if (!hasSession(request)) return reply.redirect('/sign-in', 307);
  return reply.type('text/html').send(index);
});

app.get('/*', async (request, reply) => reply.type('text/html').send(index));

await app.listen({ port, host: '127.0.0.1' });
