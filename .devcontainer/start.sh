#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_LOG="/tmp/tubeplus-backend.log"
FRONTEND_LOG="/tmp/tubeplus-frontend.log"

export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-8080}"

is_listening() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltn | grep -q ":${port} "
  else
    curl -fsS --max-time 1 "http://127.0.0.1:${port}/" >/dev/null 2>&1
  fi
}

echo "==> Starting TubePlus Go backend on ${HOST}:${PORT}..."
if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "    Backend already healthy on :${PORT}"
else
  (
    cd "${ROOT_DIR}/backend"
    nohup go run ./cmd/server >"${BACKEND_LOG}" 2>&1 </dev/null &
  )
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  if curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    echo "    Backend healthy: http://127.0.0.1:${PORT}/api/health"
  else
    echo "    WARNING: Backend did not respond yet. Check ${BACKEND_LOG}"
  fi
fi

echo "==> Starting TubePlus Vite frontend on 0.0.0.0:5173..."
if curl -fsS --max-time 2 "http://127.0.0.1:5173/" >/dev/null 2>&1; then
  echo "    Frontend already responding on :5173"
else
  (
    cd "${ROOT_DIR}"
    nohup npm --prefix frontend run dev -- --host 0.0.0.0 --port 5173 >"${FRONTEND_LOG}" 2>&1 </dev/null &
  )
  for _ in $(seq 1 20); do
    if curl -fsS --max-time 2 "http://127.0.0.1:5173/" >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  if curl -fsS --max-time 2 "http://127.0.0.1:5173/" >/dev/null 2>&1; then
    echo "    Frontend ready: http://127.0.0.1:5173/"
  else
    echo "    WARNING: Frontend did not respond yet. Check ${FRONTEND_LOG}"
  fi
fi

if [ -n "${CODESPACE_NAME:-}" ]; then
  DOMAIN="${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  echo "==> Codespaces Preview URL: https://${CODESPACE_NAME}-5173.${DOMAIN}"
fi
echo "==> Logs: ${BACKEND_LOG} | ${FRONTEND_LOG}"
