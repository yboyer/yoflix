FROM node:26.13.1-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc AS builder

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
