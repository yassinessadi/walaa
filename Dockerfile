# Walaa in a container: the server, the dashboard, schedules, blocs, tools, Telegram.
# Skills run in headless Chromium (no screen here). Recording still happens in your
# Chrome with the extension, which talks to http://localhost:4317 on your computer.
#
#   docker-setup.bat  or  ./docker-setup.sh   (one step), or: docker compose up -d --build

# 1. The app (React + MUI, with the visual editor), built once; only its files go into the image.
FROM node:22-slim AS app
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npx tsc --noEmit && npx vite build --outDir /app-build

# 2. Walaa.
# Debian 12: the system Playwright installs its browser libraries for (a floating tag moves under us).
FROM python:3.15-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8 \
    PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    WALAA_DATA=/data \
    WALAA_ENV_FILE=/data/.env \
    WALAA_HOST=0.0.0.0 \
    WALAA_HEADLESS_ONLY=1

WORKDIR /app

# Dependencies first, so code changes don't reinstall them.
COPY requirements.txt .
# Three steps, so a failed build says which one broke (and a retry reuses the ones that worked).
# Playwright's own Node needs libatomic1, which the slim image doesn't have; openssh-client is
# for Servers (SSH), off until the owner turns it on.
RUN echo 'Acquire::Retries "5";' > /etc/apt/apt.conf.d/80-retries \
    && apt-get update && apt-get install -y --no-install-recommends libatomic1 openssh-client \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --retries 5 --timeout 60 -r requirements.txt
# The browser and the system libraries it needs; its download is retried, since a slow mirror
# is the usual reason this step fails.
RUN ok=""; for i in 1 2 3; do \
        if python -m playwright install --with-deps chromium; then ok=1; break; fi; \
        echo "playwright install failed, trying again ($i of 3)"; sleep 15; \
    done; test -n "$ok" && rm -rf /var/lib/apt/lists/*

COPY walaa ./walaa
COPY examples ./examples
COPY --from=app /app-build ./frontend/dist

# Run as a normal user; everything Walaa keeps goes to the /data volume.
RUN useradd --create-home --uid 10001 walaa \
    && mkdir -p /data \
    && chown -R walaa /data
USER walaa
VOLUME ["/data"]

EXPOSE 4317
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request as u; u.urlopen(u.Request('http://127.0.0.1:4317/health', headers={'Host': 'localhost:4317'}), timeout=4)"

# uvicorn serves the app directly. One process only (no --workers): runs, the scheduler and
# Telegram live in it, and a second one on the same /data refuses to start (walaa/core/lock.py).
CMD ["uvicorn", "walaa.web.server:app", "--host", "0.0.0.0", "--port", "4317", \
     "--no-server-header", "--timeout-graceful-shutdown", "10", "--log-level", "warning"]
