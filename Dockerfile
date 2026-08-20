FROM node:22-bookworm-slim AS build

WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends build-essential python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS=--max-old-space-size=512 \
    KINDLE_DATA_DIR=/tmp/kindle-build-data \
    KINDLE_LIBRARY_DIR=/tmp/kindle-build-library
RUN BETTER_AUTH_URL=http://localhost:8080 \
    BETTER_AUTH_SECRET=build-only-secret-replaced-at-runtime-0000000000000000 \
    npm run build
RUN npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends calibre imagemagick curl tini \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --create-home --uid 10001 --shell /usr/sbin/nologin kindle \
  && install -d -m 0700 -o kindle -g kindle /data /tmp/calibre

WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/next.config.ts ./next.config.ts

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    KINDLE_DATA_DIR=/data \
    KINDLE_LIBRARY_DIR=/data/library \
    CALIBRE_TEMP_DIR=/tmp/calibre \
    QT_QPA_PLATFORM=offscreen

USER kindle
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["curl", "-fsS", "http://127.0.0.1:8080/api/health"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["sh", "-c", "mkdir -p /tmp/calibre && exec npm start"]
