// The template option: the server renders both pages from templates and ships a few lines of script for the stream.
import { Eta } from 'eta';
import Fastify from 'fastify';
import { hasSession, registerApi } from '../shared-api.mjs';

const port = Number(process.argv[2]);
const eta = new Eta({ views: new URL('./views', import.meta.url).pathname });
const app = Fastify();
registerApi(app);

app.get('/sign-in', async (request, reply) => reply.type('text/html').send(eta.render('sign-in', {})));

app.get('/jobs/:id', async (request, reply) => {
  if (!hasSession(request)) return reply.redirect('/sign-in', 307);
  return reply.type('text/html').send(eta.render('job', { id: request.params.id }));
});

await app.listen({ port, host: '127.0.0.1' });
