# TubePlus

An open-source, AI-powered hybrid video discovery and streaming platform built with **React + TypeScript + Vite + Tailwind CSS** and a **Go** backend backed by **Supabase PostgreSQL**, **Google OAuth 2.0 / OIDC**, **YouTube Data API v3 / IFrame Player**, **PeerTube / Internet Archive / Wikimedia Commons**, **FFmpeg multi-resolution HLS + Web Audio DSP**, **Cloudflare R2 (S3)**, **Groq AI**, and **WebSocket Watch Together**.

## Project Milestones

- [x] **Milestone 1**: Workspace inspection & architectural planning
- [x] **Milestone 2**: Architecture documentation & project structure
- [x] **Milestone 3**: YouTube-style React frontend with full navigation (`Home`, `Shorts`, `Subscriptions`, `History`, `Playlists`, `Your videos`, `Watch later`, `Liked videos`, `Search`, `Channel`, `Watch`, `Profile`, `Diagnostics`)
- [x] **Milestone 4**: Go modular backend & incremental Supabase PostgreSQL schema + RLS migrations (`backend/migrations/001_init.sql`, `backend/migrations/002_platform_v2.sql`)
- [x] **Milestone 5**: Google OAuth 2.0 / OIDC login, separate YouTube Channel connection (`youtube.readonly`), YouTube Data API v3 discovery & IFrame Player, plus PeerTube, Internet Archive & Wikimedia Commons open-license discovery
- [x] **Milestone 6**: Independent video upload, MIME/magic-byte validation, FFmpeg `ffprobe` + multi-resolution HLS transcoding, Cloudflare R2 / local signed media storage, and Web Audio DSP (`TubePlusAudioEngine`)
- [x] **Milestone 7**: Groq AI search query enhancement, personalized ranking, AI Discovery Assistant & authorized summaries
- [x] **Milestone 8**: User accounts (JWT + HTTP-only cookies + Google linking), playlists, watch later, likes, subscriptions, comments, preferences & watch history resume
- [x] **Milestone 9**: BitChord-inspired Watch Together WebSocket rooms (6-char codes, NTP clock-offset anchor sync, host controls)
- [x] **Milestone 10**: Automated tests (`backend/tests`), production frontend build & free-first deployment configs (Render, Cloudflare Pages / Vercel, Cloudflare R2, Supabase)

## Architecture & Guides

- [System Architecture](docs/ARCHITECTURE.md)
- [Deployment Guide (Render + Vercel/Cloudflare Pages + R2 + Supabase)](docs/DEPLOYMENT.md)
- [Environment Template](.env.example)
- [Database Schema & Migrations](backend/migrations/001_init.sql) ([v2 incremental migration](backend/migrations/002_platform_v2.sql))

## Local Quick Start

### 1. Configure Environment
Copy `.env.example` to `.env` and set any optional keys (`DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `YOUTUBE_API_KEY`, `GROQ_API_KEY`, `R2_*`). Without external keys, the backend runs with the embedded dev store (`APP_ENV=development`), open-license PeerTube / Internet Archive / Wikimedia Commons connectors, and deterministic AI fallbacks.

### 2. Run Go Backend
```bash
cd backend
go mod tidy
go test -v ./...
go run ./cmd/server
```

### 3. Run React Frontend
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

## GitHub Codespaces Quick Start

TubePlus includes a ready-to-run `.devcontainer` configuration (`Go 1.23`, `Node.js 22`, `FFmpeg`/`FFprobe`, and forwarded ports `8080` + `5173`):

1. On GitHub, click **Code -> Codespaces -> Create codespace on main**.
2. Container setup runs `.devcontainer/post-create.sh` (verifies `go`, `node`, `ffmpeg`, `ffprobe`, creates `.env` from `.env.example` if missing, installs Go modules & npm packages) and `.devcontainer/start.sh` (launches Go backend on `0.0.0.0:8080` and Vite on `0.0.0.0:5173`).
3. Open the forwarded **port `5173`** URL in the **Ports** tab (`https://<codespace>-5173.app.github.dev`). All `/api/*` HTTP & WebSocket calls proxy automatically through Vite to `127.0.0.1:8080`.
4. To verify toolchain, Go tests, frontend lint/build, and live proxy communication inside the Codespace terminal, run:
   ```bash
   bash .devcontainer/verify.sh
   ```
