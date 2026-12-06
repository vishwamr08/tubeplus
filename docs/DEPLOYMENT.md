# TubePlus Deployment & Infrastructure Guide (Free-First)

TubePlus uses a free-first stack with explicit production guardrails.

---

## 1. Database: Supabase PostgreSQL (Free Tier)

1. Sign in to [Supabase](https://supabase.com) and create a new project.
2. Under **Project Settings -> Database**, copy the **Connection String (URI)** (Session Pooler or Direct Connection) and set it as `DATABASE_URL` in `.env` / Render env vars.
3. Also copy `Project URL` (`SUPABASE_URL`), `anon public` key (`SUPABASE_ANON_KEY`), and `service_role` key (`SUPABASE_SERVICE_ROLE_KEY`) from **Project Settings -> API**.
4. Open **SQL Editor -> New query**, paste [`backend/migrations/001_init.sql`](../backend/migrations/001_init.sql), and click **Run**.
   - Creates all 15 tables, foreign keys, indexes, default categories, and RLS policies.
   - Revokes `SELECT (password_hash)` on `profiles` from Supabase `anon` and `authenticated` roles.
5. **Production safeguard**: When `ENV=production`, `DATABASE_URL` is mandatory. The Go backend will exit rather than falling back to `MemoryStore`.

---

## 2. Backend: Render (Free Web Service)

1. Push this repository to GitHub.
2. In [Render](https://render.com), choose **New -> Blueprint** (uses [`render.yaml`](../render.yaml)) or **Web Service** pointing to [`backend/Dockerfile`](../backend/Dockerfile).
3. Configure environment variables:
   - `ENV=production`
   - `DATABASE_URL=<supabase-postgres-uri>`
   - `JWT_SECRET=<random >=32 chars>`
   - `MEDIA_SIGNING_SECRET=<random >=32 chars>`
   - `FRONTEND_ORIGINS=https://your-app.pages.dev,https://your-app.vercel.app`
   - `YOUTUBE_API_KEY=<optional-youtube-data-v3-key>`
   - `GROQ_API_KEY=<optional-groq-api-key>`
4. Health check endpoint: `GET /api/health`.

### Persistent Object Storage (Required for Production Uploads)
Render's free-tier filesystem is **ephemeral** and resets on redeploys or restarts. Do **not** rely on Render free local disk as permanent video storage.
Configure an S3-compatible bucket (e.g., **Cloudflare R2** — 10 GB/month free storage, zero egress fees; paid rates apply beyond free limits):
- `S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`
- `S3_REGION=auto`
- `S3_BUCKET=tubeplus-media`
- `S3_ACCESS_KEY=<r2-access-key-id>`
- `S3_SECRET_KEY=<r2-secret-access-key>`
- `S3_PUBLIC_BASE_URL=<optional-cdn-domain>`

---

## 3. Frontend: Cloudflare Pages or Vercel (Free Tier)

### Cloudflare Pages
- Root directory: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- SPA fallback: [`frontend/public/_redirects`](../frontend/public/_redirects) (`/* /index.html 200`).
- Environment variables:
  - `VITE_API_BASE_URL=https://your-render-backend.onrender.com`
  - `VITE_WS_BASE_URL=wss://your-render-backend.onrender.com`

### Vercel
- Root directory: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- SPA fallback: [`frontend/vercel.json`](../frontend/vercel.json).
- Set `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` in Project Settings -> Environment Variables.

---

## 4. FFmpeg Setup (Windows Local Development)

FFmpeg and FFprobe are included automatically in [`backend/Dockerfile`](../backend/Dockerfile) for production. For local Windows development:
1. Download the official Windows build (`ffmpeg-release-essentials.zip`) from https://www.gyan.dev/ffmpeg/builds/ (linked from https://ffmpeg.org/download.html).
2. Extract to `C:\ffmpeg` and add `C:\ffmpeg\bin` to your User `PATH`.
3. Verify in PowerShell:
   ```powershell
   ffmpeg -version
   ffprobe -version
   ```
