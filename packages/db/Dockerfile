# Build with the repository root as the context.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS builder
RUN corepack enable && apk add --no-cache openssl
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts
# Deploy the db package with production dependencies only
RUN pnpm --filter @document-translator/db deploy --prod /out
# Generate the client into the deployed package (needs no database)
RUN cd /out && node_modules/.bin/prisma generate

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runner
RUN apk add --no-cache openssl
# Unprivileged user (the account name is only the container's)
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
WORKDIR /app
ENV NODE_ENV=production
# Seed loaders of other packages are copied here, one directory per package
ENV DT_SEED_ROOT=/app/seed
RUN mkdir /app/seed
COPY --from=builder /out ./
USER app:app
CMD ["node", "bin/migrate.mjs"]
