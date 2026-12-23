# Walaa in a container: the server, the dashboard, schedules, blocs, tools, Telegram.
# Skills run in headless Chromium (no screen here). Recording still happens in your
# Chrome with the extension, which talks to http://localhost:4317 on your computer.
#
#   docker-setup.bat  or  ./docker-setup.sh   (one step), or: docker compose up -d --build

# The Playwright of the image Walaa runs on (Microsoft's, with its browsers): change both together.
ARG PLAYWRIGHT_VERSION=1.66.1

# 1. The app (React + MUI, with the visual editor), built once; only its files go into the image.
FROM node:22-slim AS app
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx tsc --noEmit && npx vite build --outDir /app-build

# 2. Walaa, on Microsoft's Playwright image: Chromium and every library it needs are already in
# it, for amd64 and arm64, so the build runs no browser install (that step kept failing under the
# arm64 emulation of the release build). PLAYWRIGHT_VERSION (at the top) picks the image.
FROM mcr.microsoft.com/playwright/python:v${PLAYWRIGHT_VERSION}-noble

ARG PLAYWRIGHT_VERSION
ENV PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8 \
    PIP_NO_CACHE_DIR=1 \
    PIP_BREAK_SYSTEM_PACKAGES=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    WALAA_DATA=/data \
    WALAA_ENV_FILE=/data/.env \
    WALAA_HOST=0.0.0.0 \
    WALAA_HEADLESS_ONLY=1

WORKDIR /app

# Dependencies first, so code changes don't reinstall them.
COPY requirements.txt .
# openssh-client is for Servers (SSH), off until the owner turns it on.
RUN echo 'Acquire::Retries "5";' > /etc/apt/apt.conf.d/80-retries \
    && apt-get update && apt-get install -y --no-install-recommends openssh-client \
    && rm -rf /var/lib/apt/lists/*
# requirements.txt holds Playwright to the image's version (a newer one would look for other browsers).
RUN python3 -m pip install --retries 5 --timeout 60 -r requirements.txt \
    && python3 -m playwright --version | grep -q " ${PLAYWRIGHT_VERSION}$" \
    && ls -d /ms-playwright/chromium-* >/dev/null

COPY walaa ./walaa
COPY examples ./examples
# The Chrome extension, so the app can offer it as a download (Tools → Plugins).
COPY extension ./extension
COPY LICENSE.md ./LICENSE.md
COPY --from=app /app-build ./frontend/dist

# Run as a normal user; everything Walaa keeps goes to the /data volume.
RUN useradd --create-home --uid 10001 walaa \
    && mkdir -p /data \
    && chown -R walaa /data
USER walaa
VOLUME ["/data"]

EXPOSE 4317
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python3 -c "import urllib.request as u; u.urlopen(u.Request('http://127.0.0.1:4317/health', headers={'Host': 'localhost:4317'}), timeout=4)"

# uvicorn serves the app directly. One process only (no --workers): runs, the scheduler and
# Telegram live in it, and a second one on the same /data refuses to start (walaa/core/lock.py).
CMD ["uvicorn", "walaa.web.server:app", "--host", "0.0.0.0", "--port", "4317", \
     "--no-server-header", "--timeout-graceful-shutdown", "10", "--log-level", "warning"]
