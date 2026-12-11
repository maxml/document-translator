import path from 'node:path';
import { defineConfig } from 'prisma/config';

// The migration step sets the two directories for a test; by default they are the package's own.
export default defineConfig({
  schema: process.env.DT_SCHEMA_DIR ?? path.join(__dirname, 'prisma/schema'),
  migrations: { path: process.env.DT_MIGRATIONS_DIR ?? path.join(__dirname, 'prisma/migrations') },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
