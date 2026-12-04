# The production image: the built app, its migrations and the tools to apply them.
# Node matches the version the pipeline pins.
FROM node:22.12-bookworm-slim

# Figures of blog articles are drawn as text by sharp; the slim image ships no font at all.
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-dejavu-core fontconfig-config \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
# Dev dependencies stay: `loopzero start` and `drizzle-kit migrate` come from them.
RUN npm ci --include=dev --no-audit --no-fund

COPY . .
RUN npx loopzero build

# The ChatGPT credential, agent sessions, images and videos live on volumes, so a new image keeps them.
# HOST opens the server to the compose network; only Caddy publishes a port on the host.
ENV LOOPZERO_AUTH_HOME=/data/auth \
    LOOPGTM_STORAGE_DIR=/app/storage/images \
    LOOPGTM_VIDEOS_DIR=/app/storage/videos \
    PORT=3000 \
    HOST=0.0.0.0
RUN mkdir -p /data/auth /app/storage/images /app/storage/videos /app/.data \
 && chown -R node:node /data /app/storage /app/.data
USER node

EXPOSE 3000
CMD ["sh", "-c", "npx drizzle-kit migrate && exec npx loopzero start"]
