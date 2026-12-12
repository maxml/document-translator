FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
WORKDIR /app
COPY server.mjs ./
# The request log lives on a volume that the unprivileged user owns.
RUN mkdir /data && chown node:node /data
USER node
ENV PORT=5000 LOG_FILE=/data/requests.jsonl
EXPOSE 5000
CMD ["node", "server.mjs"]
