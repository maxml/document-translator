# syntax=docker/dockerfile:1.14
# Bake translation models into the image so startup needs no network access.
# Keep the LibreTranslate engine code unmodified.
ARG BASE_IMAGE=libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2
FROM ${BASE_IMAGE}

ARG MODELS_LOCK_SHA256=9a641a160ecdce0333519ff203dfb37bd5d4f6b3c556b19e173a27c2c9bf7bab
LABEL models.lock.sha256="${MODELS_LOCK_SHA256}"

COPY --chown=1032:1032 --chmod=a+rX models.lock install-models.py /tmp/translate-models/
RUN /app/venv/bin/python /tmp/translate-models/install-models.py /tmp/translate-models/models.lock && rm -rf /tmp/translate-models

HEALTHCHECK --interval=5s --timeout=5s --start-period=30s --retries=40 CMD ["python3", "-c", "import urllib.request; r = urllib.request.urlopen('http://127.0.0.1:5000/health', timeout=3); raise SystemExit(0 if 200 <= r.status < 300 else 1)"]
