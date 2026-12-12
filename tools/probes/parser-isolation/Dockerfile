# syntax=docker/dockerfile:1.14
FROM node:24.14.1-slim
WORKDIR /app
# --chmod=a+rX: the unprivileged user can read the probe, whatever the modes of the checkout.
COPY --chmod=a+rX src/ /app/
USER 65534:65534
CMD ["node", "/app/supervisor.mjs"]
