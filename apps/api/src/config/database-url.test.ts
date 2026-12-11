import { loadConfig } from './index';

const parts = {
  APP_DB_USER: 'app',
  APP_DB_PASSWORD: 'p@ss/w:rd',
  POSTGRES_DB: 'translator',
  DB_HOST: 'postgres',
  DB_PORT: '5432',
} as NodeJS.ProcessEnv;

describe('DATABASE_URL built from the credential variables', () => {
  it('builds the URL of the app role and encodes the password', () => {
    const cfg = loadConfig(parts);
    expect(cfg.DATABASE_URL).toBe('postgresql://app:p%40ss%2Fw%3Ard@postgres:5432/translator');
  });

  it('defaults the host to localhost and the port to 5432', () => {
    const cfg = loadConfig({ ...parts, DB_HOST: undefined, DB_PORT: undefined });
    expect(cfg.DATABASE_URL).toBe('postgresql://app:p%40ss%2Fw%3Ard@localhost:5432/translator');
  });

  it('keeps an explicit DATABASE_URL over the parts', () => {
    const cfg = loadConfig({ ...parts, DATABASE_URL: 'postgresql://x:y@h:1/d' });
    expect(cfg.DATABASE_URL).toBe('postgresql://x:y@h:1/d');
  });

  it('still fails when neither the URL nor the parts are given', () => {
    expect(() => loadConfig({} as NodeJS.ProcessEnv)).toThrow();
  });
});
