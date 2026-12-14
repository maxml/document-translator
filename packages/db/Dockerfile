# syntax=docker/dockerfile:1.14
# Build with the repository root as the context.
# BEGIN SHARED DEPS STAGE (identical in every Dockerfile; tools/workspace/dockerfiles.mjs enforces it)
# Depends only on the files that decide the dependencies, so all images share one cached layer set:
# package.json (it carries the packageManager pin that corepack reads), the lock file and the workspace file.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS deps
RUN corepack enable
WORKDIR /repo
COPY --chmod=a+rX package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
# END SHARED DEPS STAGE

FROM deps AS builder
RUN apk add --no-cache openssl
# --chmod=a+rX: every user may read the files and traverse the directories, whatever the modes of the checkout.
COPY --chmod=a+rX . .
RUN pnpm install --offline --frozen-lockfile --ignore-scripts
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
