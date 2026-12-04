# The render service for short videos: Chrome headless, FFmpeg and the HyperFrames CLI.
# docs/adr/0001-short-video-rendering.md explains why it runs apart from the app.
FROM node:22.23-bookworm-slim

# FFmpeg encodes; the libraries are the ones Chrome headless needs on Debian 12 (found by the spike).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates libnss3 libnspr4 libatk1.0-0 \
    libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libatspi2.0-0 libxcomposite1 libxdamage1 \
    libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 fonts-noto-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /renderer
ENV HYPERFRAMES_TELEMETRY=0 DO_NOT_TRACK=1 HYPERFRAMES_SKIP_SKILLS=1 CI=1 \
    VIDEOS_DIR=/videos PORT=8090
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && chown -R node:node /renderer && mkdir -p /videos && chown node:node /videos

USER node
# Chrome is downloaded into the image once, so a render never waits for it.
RUN node_modules/.bin/hyperframes browser ensure
COPY --chown=node:node server.mjs ./

EXPOSE 8090
CMD ["node", "server.mjs"]
