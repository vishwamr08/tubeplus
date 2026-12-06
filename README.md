# TubePlus

An open-source, AI-powered hybrid video discovery and streaming platform built with **React + TypeScript + Vite + Tailwind CSS** and a **Go** backend backed by **Supabase PostgreSQL**, **YouTube Data API v3 / IFrame Player**, **PeerTube REST API v1**, **FFmpeg HLS**, **Groq AI**, and **WebSocket Watch Together**.

## Project Milestones

- [x] **Milestone 1**: Workspace inspection & architectural planning
- [x] **Milestone 2**: Architecture documentation & project structure
- [x] **Milestone 3**: YouTube-style React frontend with full navigation (`Home`, `Shorts`, `Subscriptions`, `History`, `Playlists`, `Your videos`, `Watch later`, `Liked videos`, `Search`, `Channel`, `Watch`)
- [x] **Milestone 4**: Go modular backend & Supabase PostgreSQL schema + RLS migrations (`15` tables)
- [x] **Milestone 5**: Official YouTube Data API v3 / IFrame Player & federated PeerTube API discovery
- [x] **Milestone 6**: Independent video upload, MIME/size validation, FFmpeg HLS transcoding & HMAC-signed byte-range streaming
- [x] **Milestone 7**: Groq AI search query enhancement, personalized ranking, AI Discovery Assistant & authorized summaries
- [x] **Milestone 8**: User accounts (JWT + bcrypt), playlists, watch later, likes, subscriptions, comments & watch history resume
- [x] **Milestone 9**: BitChord-inspired Watch Together WebSocket rooms (6-char codes, NTP clock-offset anchor sync, host controls)
- [x] **Milestone 10**: Automated tests, production frontend build & free-first deployment configs (Render, Cloudflare Pages / Vercel, Supabase)

## Architecture & Guides

- [System Architecture](docs/ARCHITECTURE.md)
- [Deployment Guide (Render + Vercel/Cloudflare Pages + Supabase)](docs/DEPLOYMENT.md)
- [Environment Template](.env.example)
- [Database Schema & RLS Migrations](backend/migrations/001_init.sql)

## Local Quick Start

### 1. Configure Environment
Copy `.env.example` to `.env` and set any optional keys (`DATABASE_URL`, `YOUTUBE_API_KEY`, `GROQ_API_KEY`). Without external keys, the backend runs with the embedded dev store, open-license Creative Commons catalog, PeerTube federation, and deterministic AI fallbacks.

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
