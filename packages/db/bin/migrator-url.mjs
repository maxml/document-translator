// The URL the migration step connects with. An explicit DATABASE_URL wins; otherwise it is built from the component
// variables the shipped environment provides, with user, password and database name percent-encoded, so a password
// such as `p@ss/w:rd` reaches the server literally. (The same encoding as databaseUrlFromParts of the config package;
// this file cannot import it because the migration image holds the database package alone.)
export function migratorUrl(env) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const user = env.MIGRATOR_DB_USER;
  const password = env.MIGRATOR_DB_PASSWORD;
  const db = env.POSTGRES_DB;
  if (!user || !password || !db) return '';
  const host = env.DB_HOST || 'localhost';
  const port = env.DB_PORT || '5432';
  return `postgres://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(db)}`;
}
