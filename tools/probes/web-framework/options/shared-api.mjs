// The API routes the single-page option and the template option share: sign in, who am I, and an event stream.
// The Next.js option has its own copies as route handlers.

export function hasSession(request) {
  return (request.headers.cookie ?? '').includes('session=probe');
}

export function registerApi(app) {
  app.post('/auth/sign-in', async (request, reply) => {
    reply.header('Set-Cookie', 'session=probe; Path=/; HttpOnly');
    return reply.redirect('/jobs/demo', 303);
  });

  app.get('/auth/me', async (request, reply) => {
    const signedIn = hasSession(request);
    return reply.code(signedIn ? 200 : 401).send({ signedIn });
  });

  app.get('/events', async (request, reply) => {
    if (!hasSession(request)) return reply.code(401).send('unauthorized');
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      raw.write(`id: ${n}\ndata: ${JSON.stringify({ progress: n * 25 })}\n\n`);
      if (n === 4) {
        clearInterval(timer);
        raw.end();
      }
    }, 50);
    raw.on('close', () => clearInterval(timer));
  });
}
