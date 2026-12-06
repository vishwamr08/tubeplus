# TUBEPLUS — DEPLOYMENT & ENVIRONMENT GUIDE

---

## 1. Required Environment Variables

All secrets MUST stay backend-only (`.env`, Render Environment, GitHub Codespaces Secrets). Never prefix backend secrets with `VITE_` or commit `.env` to Git (`.env` is gitignored).

### Core Backend Required Variables
| Variable | Purpose | Local `.env` Status | Production Requirement |
| :--- | :--- | :--- | :--- |
| `YOUTUBE_API_KEY` | YouTube Data API v3 (`search.list`, `videos.list`) | `SET` | Required for live YouTube search & feed |
| `DATABASE_URL` | Supabase PostgreSQL connection string | Unset (`MemoryStore` fallback) | **Required** (`ENV=production` refuses startup without it) |
| `JWT_SECRET` | HMAC key (>= 32 chars) for auth tokens | Unset (dev ephemeral/default) | **Required** (`generateValue: true` in `render.yaml`) |
| `MEDIA_SIGNING_SECRET` | HMAC key (>= 32 chars) for signed local media URLs | Unset (dev ephemeral/default) | **Required** (`generateValue: true` in `render.yaml`) |
| `APP_BASE_URL` | Public backend origin (OAuth & media base) | Defaults to `http://localhost:8080` | Must match deployed backend HTTPS URL |
| `FRONTEND_ORIGINS` | Comma-separated allowed CORS / WebSocket origins | Defaults to `localhost:5173`, `127.0.0.1:5173` | Must include deployed frontend origin(s) |

### Optional Integrations (Gracefully Degrade When Unset)
| Variable | Purpose | Effect When Unset |
| :--- | :--- | :--- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `YOUTUBE_REDIRECT_URI` | Google OAuth 2.0 Sign-In & YouTube account connect | Email/password auth works; UI displays `"Google OAuth is not configured on backend"` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT`, `S3_REGION`, `S3_PUBLIC_BASE_URL` | Cloudflare R2 / S3 persistent creator upload storage | Creator uploads fall back to `./storage` (`MEDIA_STORAGE_DIR`) |
| `GROQ_API_KEY`, `GROQ_MODEL` | Groq AI query rewrite & YouTube-grounded discovery assistant | Falls back cleanly to deterministic keyword / YouTube Data API v3 results |

### Frontend Build Variables (`frontend/.env`)
- Leave `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` unset in local Vite dev and GitHub Codespaces so Vite proxies `/api` -> `127.0.0.1:8080`.
- When deploying frontend (e.g. Vercel, configured via `frontend/vercel.json`) separately from backend (e.g. Render, configured via `render.yaml`), set `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` to the backend's `https://` and `wss://` origins.

---

## 2. Database Migration Order (Supabase PostgreSQL)

Apply all SQL migrations in numerical order against your target PostgreSQL database before running the production backend (`ENV=production`):
1. `backend/migrations/001_init.sql`
2. `backend/migrations/002_platform_v2.sql`
3. `backend/migrations/003_complete_platform.sql`
4. `backend/migrations/004_youtube_only_fixes.sql`

The backend verifies `DATABASE_URL` via `pgx/v5` at startup when configured.

---

## 3. Google Cloud Console Configuration (For Google Sign-In)

1. In Google Cloud Console -> **APIs & Services -> Credentials**, create an OAuth 2.0 Web Application Client ID.
2. Under **Authorized redirect URIs**, register exact backend callback endpoints:
   - Local: `http://localhost:8080/api/auth/google/callback` and `http://localhost:8080/api/youtube/connect/callback`
   - Production / Codespaces: `<APP_BASE_URL>/api/auth/google/callback` and `<APP_BASE_URL>/api/youtube/connect/callback`
3. Copy the Client ID and Client Secret into backend-only `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

---

## 4. Local / Codespaces & Production Startup Commands

- **Codespaces Dev Container:** `.devcontainer/devcontainer.json` installs Go 1.23, Node.js 22, and FFmpeg/FFprobe (`bash .devcontainer/verify.sh` verifies toolchain).
- **Backend (`backend/`):**
  ```bash
  go vet ./...
  go test -race -v ./...
  go run ./cmd/server
  ```
- **Frontend (`frontend/`):**
  ```bash
  npm ci
  npm run lint
  npm test
  npm run build
  ```
- **Production Deployment:**
  - **Backend:** Use `render.yaml` (`rootDir: backend`, `dockerfilePath: ./Dockerfile`, health check `/api/health`) and configure secret env vars in Render dashboard.
  - **Frontend:** Deploy `frontend/` (`npm run build` -> `dist/`) to Vercel (`frontend/vercel.json` handles SPA routing) with `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` pointing to the Render service.
