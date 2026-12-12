import { databaseUrlFromParts, resolveDatabaseUrl } from './database-url';

const parts = { APP_DB_USER: 'app', APP_DB_PASSWORD: 'p@ss/w:rd', POSTGRES_DB: 'translator', DB_HOST: 'postgres', DB_PORT: '5432' };

describe('the application-role URL both apps use', () => {
  test('is built from the component variables, with user, password and database encoded', () => {
    expect(databaseUrlFromParts(parts)).toBe('postgresql://app:p%40ss%2Fw%3Ard@postgres:5432/translator');
  });

  test('defaults the host and the port, and is undefined without user, password or database', () => {
    expect(databaseUrlFromParts({ ...parts, DB_HOST: undefined, DB_PORT: undefined })).toBe('postgresql://app:p%40ss%2Fw%3Ard@localhost:5432/translator');
    for (const missing of ['APP_DB_USER', 'APP_DB_PASSWORD', 'POSTGRES_DB']) {
      expect(databaseUrlFromParts({ ...parts, [missing]: '' })).toBeUndefined();
    }
  });

  test('an explicit DATABASE_URL wins; with nothing to build from the error names the variables', () => {
    expect(resolveDatabaseUrl({ ...parts, DATABASE_URL: 'postgresql://x:y@h:1/d' })).toBe('postgresql://x:y@h:1/d');
    expect(resolveDatabaseUrl(parts)).toBe('postgresql://app:p%40ss%2Fw%3Ard@postgres:5432/translator');
    expect(() => resolveDatabaseUrl({})).toThrow(/DATABASE_URL.*APP_DB_USER/);
  });
});
