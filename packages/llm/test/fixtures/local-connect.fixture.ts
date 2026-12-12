import http from 'node:http';

test('allows loopback HTTP', async () => {
  const server = http.createServer((_request, response) => response.end('ok'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('missing port');
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    expect(response.status).toBe(200);
    await response.text();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
