import { buildServer } from '../server';
import type { AppDatabase } from '../db';
import type { AuthService } from '../auth';

const database: AppDatabase = {
  connect: jest.fn(),
  disconnect: jest.fn(),
  ping: jest.fn().mockResolvedValue('ok'),
  listUsers: jest.fn().mockResolvedValue([]),
  createUser: jest.fn(),
};

async function get(url: string, key: string | undefined) {
  const previous = process.env.OPENAI_API_KEY;
  if (key === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = key;
  const app = await buildServer({
    database,
    auth: {} as AuthService,
    corsOrigin: '*',
    logLevel: 'silent',
  });
  try {
    return await app.getHttpAdapter().getInstance().inject({ method: 'GET', url });
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
}

describe('readiness without a provider key', () => {
  it('answers liveness with 200 while the key is empty', async () => {
    const res = await get('/healthz/live', '');
    expect(res.statusCode).toBe(200);
  });

  it('names provider_key as degraded and still answers 200 when the key is empty', async () => {
    const res = await get('/healthz/ready', '');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.checks.provider_key.status).toBe('degraded');
    expect(body.checks.db.status).toBe('ok');
    expect(body.status).toBe('degraded');
  });

  it('names provider_key as degraded when the key is not set at all', async () => {
    const res = await get('/healthz/ready', undefined);
    expect(res.json().checks.provider_key.status).toBe('degraded');
  });

  it('reports provider_key ok when a key is present, without echoing it', async () => {
    const res = await get('/healthz/ready', 'sk-test-not-a-real-key');
    const body = res.json();
    expect(body.checks.provider_key.status).toBe('ok');
    expect(body.status).toBe('ok');
    expect(res.body).not.toContain('sk-test-not-a-real-key');
  });
});
