import * as path from 'node:path';

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set`);
  }
  return value;
}

export const adminUrl = (): string => requireEnv('DT_TEST_ADMIN_URL');
export const migratorUrl = (): string => requireEnv('DT_TEST_MIGRATOR_URL');
export const appUrl = (): string => requireEnv('DT_TEST_APP_URL');

export function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

export const repoRoot: string = path.resolve(__dirname, '../../../..');
