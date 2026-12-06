#!/usr/bin/env bash
set -euo pipefail

export GOPATH="${GOPATH:-/go}"
case ":$PATH:" in
  *:/usr/local/go/bin:*) ;;
  *) export PATH="/usr/local/go/bin:${GOPATH}/bin:${PATH}" ;;
esac

echo "==> 1. Toolchain & Media Binaries"
go version
node --version
npm --version
ffmpeg -version | head -n 1
ffprobe -version | head -n 1

echo "==> 2. Backend Tests & Build"
(cd backend && go mod verify && test -z "$(gofmt -l .)" && go vet ./... && go test -race -v ./... && go build ./...)

echo "==> 3. Frontend Lint & Production Build"
npm --prefix frontend run lint
npm --prefix frontend run build

echo "==> 4. Live Server & Vite Proxy Smoke Check"
bash .devcontainer/start.sh

curl -fsS http://127.0.0.1:8080/api/health
echo ""
curl -fsS "http://127.0.0.1:8080/api/home?page=1&limit=4" | head -c 300
echo ""
curl -fsS http://127.0.0.1:5173/api/health
echo ""
curl -fsS "http://127.0.0.1:5173/api/home?page=1&limit=4" | head -c 300
echo ""
echo "==> All Codespaces verification checks passed."
