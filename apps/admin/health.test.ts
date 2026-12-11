import { describe, expect, it } from 'vitest';
import { GET } from './app/health/route';

describe('admin /health route', () => {
  it('answers 200 with a JSON body and no caching', async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ status: 'ok', service: 'admin' });
  });
});
