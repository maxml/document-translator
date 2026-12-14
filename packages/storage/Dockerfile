# Build with the repository root as the context.
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS builder
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts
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
