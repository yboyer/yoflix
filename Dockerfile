FROM node:26.15.0-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS builder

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
