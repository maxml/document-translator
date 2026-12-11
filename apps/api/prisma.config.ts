import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Prisma 7 reads the connection URL here, not from the schema, and no longer loads .env itself.
// `prisma generate` needs no database, so an unset DATABASE_URL must not stop it (postinstall,
// Docker build); Migrate commands fail on the empty URL with their own clear error.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
