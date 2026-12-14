# syntax=docker/dockerfile:1.14
# Build with: docker build -f apps/admin/Dockerfile -t document-translator-admin .
# (the build context must be the repository root)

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
# --chmod=a+rX: every user may read the files and traverse the directories, whatever the modes of the checkout.
COPY --chmod=a+rX . .
RUN pnpm install --offline --frozen-lockfile
# Build the interface package the admin application takes its components and styles from.
RUN pnpm --filter "admin^..." build
RUN pnpm --filter admin build

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3100
# Next standalone binds to $HOSTNAME, which Docker sets to the container id: bind every interface.
ENV HOSTNAME=0.0.0.0
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
COPY --from=builder /repo/apps/admin/.next/standalone ./
COPY --from=builder /repo/apps/admin/.next/static ./apps/admin/.next/static
RUN mkdir -p /app/apps/admin/.next/cache && chown -R app:app /app/apps/admin/.next/cache
WORKDIR /app/apps/admin
USER app:app
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
