# syntax=docker/dockerfile:1.14
# Build with: docker build -f apps/worker/Dockerfile -t document-translator-worker .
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
# "worker^..." builds the worker's workspace dependencies (by graph, so it cannot go stale),
# then the worker itself; their dist output is what the worker's tsc resolves against.
RUN pnpm --filter "worker^..." build
RUN pnpm --filter worker build
# Pruned production deployment: production dependencies only, no repository source.
# --ignore-scripts: the injected db copy's postinstall `prisma generate` cannot find the repo's
# tsconfig.base.json there; the client is already compiled into db's dist by the build.
RUN pnpm --filter worker deploy --prod --ignore-scripts /out

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runner
# Run as an unprivileged user; the application bundle stays root-owned and read-only.
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
# The two file store roots (STORAGE_UPLOAD_ROOT and STORAGE_RESULT_ROOT of .env.example) exist and belong to the
# runtime user; a named volume mounted over them takes this ownership on its first use.
RUN mkdir -p /data/uploads /data/results && chown -R app:app /data
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4100
COPY --from=builder /out/node_modules ./node_modules
COPY --from=builder /out/package.json ./package.json
COPY --from=builder /repo/apps/worker/dist ./dist
USER app:app
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/healthz/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
