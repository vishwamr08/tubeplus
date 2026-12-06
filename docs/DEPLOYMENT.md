# TubePlus Setup & Deployment Guide

TubePlus uses a free-first stack with explicit production guardrails. Do **not** deploy publicly or enable paid plans without verifying your quotas and secrets.

---

## 1. Google OAuth 2.0 Setup (Sign-In & Separate YouTube Connection)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Go to **APIs & Services -> OAuth consent screen**, configure External/Internal app details, and add test users while in Testing mode.
3. Under **Credentials -> Create Credentials -> OAuth client ID (Web application)**, configure **Authorized redirect URIs**:
   - Local Sign-in: `http://localhost:8080/api/auth/google/callback`
   - Local YouTube Connection: `http://localhost:8080/api/youtube/connect/callback`
   - Production: `https://<your-backend>/api/auth/google/callback` and `https://<your-backend>/api/youtube/connect/callback`
4. Copy **Client ID** (`GOOGLE_CLIENT_ID`) and **Client Secret** (`GOOGLE_CLIENT_SECRET`) into `.env` (backend only — never expose `GOOGLE_CLIENT_SECRET` in `frontend/`).

---

## 2. YouTube Data API v3 Setup

1. In the same Google Cloud Console project, go to **APIs & Services -> Library**.
2. Enable **YouTube Data API v3**.
3. Under **Credentials -> Create Credentials -> API key**, create an API key (`YOUTUBE_API_KEY`) and optionally restrict it to YouTube Data API v3.
4. Note: Default free quota is 10,000 units/day. TubePlus caches search/video/category responses and automatically cools down if `quotaExceeded` is returned.

---

## 3. Supabase PostgreSQL & Incremental Migrations

1. Create a project in [Supabase](https://supabase.com).
2. Under **Project Settings -> Database**, copy the Connection String (`DATABASE_URL`), plus `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
3. Open **SQL Editor -> New query** and apply migrations **in order** (preserving existing data):
   - First run [`backend/migrations/001_init.sql`](../backend/migrations/001_init.sql)
   - Then run [`backend/migrations/002_platform_v2.sql`](../backend/migrations/002_platform_v2.sql) (adds `google_sub`, `youtube_connections`, `source_sync_status`, `archive`/`wikimedia` constraints, licence/attribution columns, and `media_metadata` JSONB).
4. **Production safeguard**: When `ENV=production`, `DATABASE_URL` is mandatory and `MemoryStore` fallback is disabled.

---

## 4. Cloudflare R2 (S3-Compatible Object Storage)

Render's free-tier disk is ephemeral. For persistent uploaded video/HLS storage in production:
1. Open [Cloudflare Dashboard -> R2 Object Storage](https://dash.cloudflare.com/) and create a bucket (e.g., `tubeplus-media`).
   - Free tier includes 10 GB/month storage and zero egress fees (standard R2 pricing applies beyond free tier).
2. Create an R2 API Token with **Object Read & Write** permissions for that bucket.
3. Configure `.env` / Render environment variables:
   - `R2_ACCOUNT_ID=<cloudflare-account-id>`
   - `R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`
   - `R2_BUCKET_NAME=tubeplus-media`
   - `R2_ACCESS_KEY_ID=<r2-access-key>`
   - `R2_SECRET_ACCESS_KEY=<r2-secret-key>`
   - `S3_REGION=auto`
   - `S3_PUBLIC_BASE_URL=<optional-r2-custom-domain>`

---

## 5. FFmpeg Setup (Windows Local Development)

FFmpeg and FFprobe are preinstalled inside [`backend/Dockerfile`](../backend/Dockerfile) and `.github/workflows/ci.yml`. For local Windows development:
1. Download `ffmpeg-release-essentials.zip` from https://www.gyan.dev/ffmpeg/builds/ (linked from https://ffmpeg.org/download.html).
2. Extract to `C:\ffmpeg` and add `C:\ffmpeg\bin` to your User `PATH`.
3. Verify:
   ```powershell
   ffmpeg -version
   ffprobe -version
   ```
