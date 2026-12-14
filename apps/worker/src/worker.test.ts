import { buildWorker } from './worker';

describe('worker shell', () => {
  it('answers liveness with 200 and a body that names the service', async () => {
    const app = await buildWorker();
    try {
      const res = await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: '/healthz/live' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok', service: 'worker' });
    } finally {
      await app.close();
    }
  });

  it('answers nothing but health checks', async () => {
    const app = await buildWorker();
    try {
      const res = await app.getHttpAdapter().getInstance().inject({ method: 'GET', url: '/jobs' });
      expect(res.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
