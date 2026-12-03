FROM node:26.14.0-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS builder

WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci
COPY services ./services

USER node

ENV YOFLIX_SERVICE=uploader
CMD ["sh", "-c", "case \"$YOFLIX_SERVICE\" in \
      uploader) exec node services/uploader/index.ts ;; \
      worker) exec node services/worker/index.ts ;; \
      *) echo 'YOFLIX_SERVICE must be uploader or worker' >&2; exit 1 ;; \
    esac"]
