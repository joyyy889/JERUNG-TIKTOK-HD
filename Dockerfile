# JERUNG HD — site, admin preview and HD backend in one image.
FROM node:22-bookworm-slim

# FFprobe reports the technical stream details the TikTok checker shows.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY frontend/server/ ./frontend/server/
COPY reviews/store.mjs ./reviews/
COPY frontend/public/ ./frontend/site/
COPY frontend/client-engine/ ./frontend/client-engine/
COPY frontend/client-build.mjs ./frontend/client-build.mjs
RUN node frontend/client-build.mjs /app/frontend/site/client-engine
# The admin page is served only through the guarded /joyniky/ route.
COPY frontend/public/joyniky/index.html ./frontend/admin/index.html
RUN rm -rf ./frontend/site/joyniky

ENV NODE_ENV=production
# Client activation requires explicit Phase 3 configuration.
ENV HD_LOCAL_PROCESSING=0
EXPOSE 8080
USER node
CMD ["node","frontend/server/app.mjs"]
