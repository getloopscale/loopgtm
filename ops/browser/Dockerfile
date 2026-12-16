# The bots' browser: Chrome on a virtual screen, watched through noVNC (supervisor.mjs).
# It runs with seccomp-chrome.json, which lets Chrome's sandbox create a user namespace without
# giving the container CAP_SYS_ADMIN.
FROM node:22.23-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg xvfb x11vnc novnc websockify \
    fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
    > /etc/apt/sources.list.d/google.list \
 && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /profiles /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix && chown node:node /profiles

WORKDIR /browser
COPY --chown=node:node supervisor.mjs sign-in.mjs chrome-args.mjs stop-process.mjs ./
USER node
ENV PROFILES_DIR=/profiles PORT=8091 WEB_PORT=6080 CDP_PORT=9223 HOME=/home/node
EXPOSE 8091 6080 9223
CMD ["node", "supervisor.mjs"]
