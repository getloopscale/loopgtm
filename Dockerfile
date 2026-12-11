# The production image: the built app, its migrations and the tools to apply them.
# Node matches the version the pipeline pins.
FROM node:22.12-bookworm-slim

# Figures of blog articles are drawn as text by sharp; the slim image ships no font at all.
# fontconfig brings fc-cache, which indexes the brand face the diagrams use (Hanken Grotesk, OFL).
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-dejavu-core fontconfig-config fontconfig \
 && rm -rf /var/lib/apt/lists/*
COPY ops/fonts/HankenGrotesk-Variable.ttf ops/fonts/HankenGrotesk-OFL.txt /usr/share/fonts/truetype/hanken/
RUN fc-cache -f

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
# The server replaces the shell as process 1, so `docker stop` reaches it and the job worker lets a
# bot answer in progress finish. Through `npx`, npx was process 1 and exited at once, and the server
# died with it.
CMD ["sh", "-c", "npx drizzle-kit migrate && exec ./node_modules/.bin/loopzero start"]
