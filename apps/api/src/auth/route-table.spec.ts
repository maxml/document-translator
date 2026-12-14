import { FastifyAdapter } from '@nestjs/platform-fastify';
import { trackRoutes } from './test-helpers';

const handler = async () => ({ ok: true });
const byKey = (r: { method: string; path: string }) => `${r.method} ${r.path}`;
const sorted = (routes: Array<{ method: string; path: string }>) => [...routes].sort((a, b) => (byKey(a) < byKey(b) ? -1 : byKey(a) > byKey(b) ? 1 : 0));

describe('trackRoutes', () => {
  test('records one entry per method with the full path, without HEAD and OPTIONS', async () => {
    const instance = new FastifyAdapter().getInstance();
    const routes = trackRoutes(instance);
    instance.get('/a', handler);
    instance.post('/a/:id', handler);
    instance.delete('/b/c', handler);
    instance.get('/files/*', handler);
    instance.put('/x/:y/z', handler);
    await instance.ready();
    expect(sorted(routes)).toEqual([
      { method: 'DELETE', path: '/b/c' },
      { method: 'GET', path: '/a' },
      { method: 'GET', path: '/files/*' },
      { method: 'POST', path: '/a/:id' },
      { method: 'PUT', path: '/x/:y/z' },
    ]);
    await instance.close();
  });

  test('records routes of a prefixed child plugin with the prefix', async () => {
    const instance = new FastifyAdapter().getInstance();
    const routes = trackRoutes(instance);
    instance.register(async (child) => { child.get('/inner', handler); }, { prefix: '/p' });
    await instance.ready();
    expect(routes).toEqual([{ method: 'GET', path: '/p/inner' }]);
    await instance.close();
  });
});
