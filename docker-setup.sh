#!/bin/sh
# Walaa in Docker, in one step (Linux, macOS). On Windows: docker-setup.bat
set -e
cd "$(dirname "$0")"

echo
echo " Walaa in Docker"
echo " ==============="
echo

if ! command -v docker >/dev/null 2>&1; then
  echo " Docker is not installed: https://docs.docker.com/get-docker/"
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo " Docker is installed but not running (or you need sudo / the docker group). Start it and try again."
  exit 1
fi

# The first time: .env from .env.example, with a long random secret for SearXNG.
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  echo " Made .env from .env.example. Your keys can go in it later (see the comments inside)."
fi
if grep -Eq '^SEARXNG_SECRET=(change-me)?[[:space:]]*$' .env; then
  secret=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  tmp=$(mktemp)
  sed "s/^SEARXNG_SECRET=.*/SEARXNG_SECRET=$secret/" .env >"$tmp" && cat "$tmp" >.env && rm -f "$tmp"
  echo " Put a new random SEARXNG_SECRET in .env."
fi

echo
echo " Building and starting Walaa and SearXNG. The first time takes a few minutes..."
echo
docker compose up -d --build

echo
echo " Waiting for Walaa to answer..."
i=0
until curl -fsS http://localhost:4317/health >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo " Walaa is still starting. Look with: docker compose logs walaa"
    exit 0
  fi
  sleep 2
done
echo " Walaa is running: http://localhost:4317"
echo
echo " Stop it with:     docker compose down"
echo " Update it with:   ./docker-setup.sh again (your data stays in the walaa-data volume)"
