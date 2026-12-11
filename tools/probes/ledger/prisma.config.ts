import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    // `prisma generate` does not connect, so the url is only a placeholder there.
    url: process.env.MIGRATOR_URL ?? 'postgres://unused:unused@127.0.0.1:1/unused',
  },
})
