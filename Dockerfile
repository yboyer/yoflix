FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS builder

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
