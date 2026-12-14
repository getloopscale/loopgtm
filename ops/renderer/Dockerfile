# The render service for short videos: Chrome headless, FFmpeg and the HyperFrames CLI.
# It runs apart from the app, with its own memory limit, because a render does not fit beside it:
# a 15 second 1080x1920 composition peaked at about 1.8 GB on the 2 CPU production server, while
# the app container is capped at 1.5 CPU and 2 GB.
# HyperFrames (Apache-2.0) was chosen over Remotion, whose license is free only up to 3 employees,
# because companies of any size install LoopGTM. It is young (0.10.x) and sits behind one render
# interface (src/server/video/renderer.ts), so it can be replaced. Compositions load GSAP and fonts
# from a CDN, so this container needs network access unless those files are vendored.
FROM node:22.23-bookworm-slim

# FFmpeg encodes; the libraries are the ones Chrome headless needs on Debian 12 (found by the spike).
# Python and Tesseract run validate_demo.py, which checks every render before the app takes it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates libnss3 libnspr4 libatk1.0-0 \
    libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libatspi2.0-0 libxcomposite1 libxdamage1 \
    libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2 fonts-noto-core fonts-noto-color-emoji \
    python3 tesseract-ocr tesseract-ocr-eng \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /renderer
ENV HYPERFRAMES_TELEMETRY=0 DO_NOT_TRACK=1 HYPERFRAMES_SKIP_SKILLS=1 CI=1 \
    VIDEOS_DIR=/videos PORT=8090
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && chown -R node:node /renderer && mkdir -p /videos && chown node:node /videos

USER node
# Chrome is downloaded into the image once, so a render never waits for it.
RUN node_modules/.bin/hyperframes browser ensure
COPY --chown=node:node server.mjs collect.mjs mix.mjs score.mjs validate_demo.py ./

EXPOSE 8090
CMD ["node", "server.mjs"]
