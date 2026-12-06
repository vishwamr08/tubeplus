#!/usr/bin/env bash
set -euo pipefail

echo "==> Checking toolchain versions..."
go version
node -v
npm -v
ffmpeg -version | head -n 2
ffprobe -version | head -n 2

if [ ! -f .env ] && [ -f .env.example ]; then
  echo "==> Creating .env from .env.example for development..."
  cp .env.example .env
fi

echo "==> Downloading Go backend modules..."
(cd backend && go mod download)

echo "==> Installing frontend npm dependencies..."
npm --prefix frontend ci

echo "==> TubePlus Codespace setup complete."
