FROM node:24.14.1-slim
WORKDIR /app
COPY src/ /app/
USER 65534:65534
CMD ["node", "/app/supervisor.mjs"]
