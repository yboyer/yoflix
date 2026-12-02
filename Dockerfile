FROM node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS builder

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
