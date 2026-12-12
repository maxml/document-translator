# Build with the repository root as the context.
# BEGIN SHARED DEPS STAGE (identical in every Dockerfile; tools/workspace/dockerfiles.mjs enforces it)
# Depends only on the files that decide the dependencies, so all images share one cached layer set:
# package.json (it carries the packageManager pin that corepack reads), the lock file and the workspace file.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS deps
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
# END SHARED DEPS STAGE

FROM deps AS builder
COPY . .
RUN pnpm install --offline --frozen-lockfile --ignore-scripts
RUN pnpm --filter @document-translator/shared-types build
RUN pnpm --filter @document-translator/storage build
RUN pnpm --filter @document-translator/storage deploy --prod /out

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runner
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /out ./
# Fresh named volumes inherit ownership from the image mount directories.
RUN mkdir -p /data/uploads /data/results && chown -R 10001:10001 /data
USER 10001:10001
CMD ["node", "-e", "require('/app')"]
