#!/usr/bin/env bash
set -euo pipefail

export GOPATH="${GOPATH:-/go}"
case ":$PATH:" in
  *:/usr/local/go/bin:*) ;;
  *) export PATH="/usr/local/go/bin:${GOPATH}/bin:${PATH}" ;;
esac

echo "==> Checking toolchain versions..."
go version
node --version
npm --version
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
