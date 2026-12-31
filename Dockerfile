# JERUNG HD — site, admin preview and HD backend in one image.
FROM node:22-bookworm-slim

# FFprobe reports the technical stream details the TikTok checker shows.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY frontend/server/ ./server/
COPY frontend/public/ ./site/
COPY frontend/client-engine/ ./client-engine/
COPY frontend/client-build.mjs ./client-build.mjs
RUN node client-build.mjs /app/site/client-engine
# The admin page is served only through the guarded /joyniky/ route.
COPY frontend/public/joyniky/index.html ./admin/index.html
RUN rm -rf ./site/joyniky

ENV NODE_ENV=production
EXPOSE 8080
USER node
CMD ["node","server/app.mjs"]
