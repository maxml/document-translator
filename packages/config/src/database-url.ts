/**
 * The URL of the application role, built from the component variables the shipped environment provides
 * (APP_DB_USER, APP_DB_PASSWORD, POSTGRES_DB, DB_HOST, DB_PORT). The one implementation both apps use.
 * Returns undefined when the user, the password or the database name is missing.
 */
export function databaseUrlFromParts(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const user = env['APP_DB_USER'];
  const password = env['APP_DB_PASSWORD'];
  const db = env['POSTGRES_DB'];
  if (!user || !password || !db) {
    return undefined;
  }
  const host = env['DB_HOST'] || 'localhost';
  const port = env['DB_PORT'] || '5432';
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(db)}`;
}

/** An explicit DATABASE_URL wins; otherwise the URL is built from the parts. Throws, naming the variables, when neither is there. */
export function resolveDatabaseUrl(env: Readonly<Record<string, string | undefined>>): string {
  const url = env['DATABASE_URL'] || databaseUrlFromParts(env);
  if (!url) {
    throw new Error('DATABASE_URL is required, or APP_DB_USER, APP_DB_PASSWORD and POSTGRES_DB (with DB_HOST and DB_PORT)');
  }
  return url;
}
