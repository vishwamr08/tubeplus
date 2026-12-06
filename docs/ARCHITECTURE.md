# TubePlus System Architecture

TubePlus is a full-stack, open-source, AI-assisted video discovery and streaming platform combining a familiar YouTube-style React interface with a modular Go backend, Supabase PostgreSQL persistence, authorized external video integrations (YouTube & PeerTube), an independent FFmpeg/HLS streaming pipeline, Groq AI discovery, and BitChord-inspired Watch Together synchronization.

---

## 1. High-Level Component Diagram

```
+-------------------------------------------------------------------+
|                     React + Vite + Tailwind UI                    |
|  - YouTube-style Layout (Header, Guide Sidebar, Grid, Watch,      |
|    Shorts, Search, Channel, Library, Upload, Watch Together)      |
|  - YouTube IFrame Player API (Source A)                           |
|  - HTML5 + hls.js Player (Source B PeerTube & Source C Own)       |
|  - TanStack Query + Auth Context + NTP-offset WatchTogetherClient |
+---------------------------------+---------------------------------+
                                  | HTTPS REST (/api/v1/*) + WSS (/ws/watch-together)
                                  v
+-------------------------------------------------------------------+
|                        Go Modular Backend                         |
|  cmd/server/main.go                                               |
|  internal/                                                        |
|    config/       - env validation & startup checks                |
|    middleware/   - CORS, slog logging, rate limit, JWT auth       |
|    youtube/      - YouTube Data API v3 client + quota cache       |
|    peertube/     - PeerTube REST v1 federated client              |
|    media/        - upload validation, FFmpeg HLS/thumb pipeline   |
|    streaming/    - HMAC signed URLs, byte-range MP4 & HLS serving |
|    recommendations/ - personalized ranking + Groq AI integration  |
|    search/       - unified multi-source search + AI enhancement   |
|    playlists/    - playlists, watch later, likes, subscriptions   |
|    history/      - watch history & playback resume                |
|    websocket/    - Watch Together room hub & anchor sync          |
|    cache/        - in-memory TTL cache + optional Redis adapter   |
|    database/     - Supabase PostgreSQL (pgx) + local dev fallback |
+--------+-------------------+-------------------+------------------+
         |                   |                   |
         v                   v                   v
+----------------+  +------------------+  +---------------------+
| Supabase PG    |  | External APIs    |  | Media Storage       |
| - 15 tables    |  | - YouTube Data   |  | - Local ./storage   |
| - FKs/Indexes  |  |   API v3         |  | - Optional S3 / R2  |
| - RLS Policies |  | - PeerTube v1    |  |   signed/HLS assets |
+----------------+  | - Groq LLM API   |  +---------------------+
                    +------------------+
```

---

## 2. Hybrid Content Source Model

Every video record separates `source_type` and `source_id` in both API payloads and PostgreSQL (`videos` + `video_sources`):

| Source | `source_type` | Discovery & Metadata | Playback Mechanism | Policy & Constraints |
|---|---|---|---|---|
| **Source A** | `youtube` | Official YouTube Data API v3 (`YOUTUBE_API_KEY`) | Official YouTube IFrame Player API | No stream scraping, no ad bypass, no YT downloads |
| **Source B** | `peertube` | Public PeerTube `/api/v1/videos` & `/search` | Permitted HLS/MP4 URLs from instance | Respects instance federation & licensing |
| **Source C** | `own` | TubePlus PostgreSQL + local/S3 storage | Signed `/api/v1/media/:id/stream` (HLS `.m3u8` / MP4) | Ad-free, PiP, background audio, offline download |

---

## 3. Media Processing Pipeline (Source C)

```
POST /api/v1/media/upload (JWT protected, size & MIME validated)
   -> Store original safely under storage/originals/<id>.<ext>
   -> Async Worker:
       1. Probe metadata (ffprobe if installed; fallback file size/type)
       2. Transcode / Package HLS multi-rendition (720p, 480p, master.m3u8) via FFmpeg
       3. Extract thumbnail JPEG at ~10% duration (or fallback poster)
       4. Update video status = "ready", publish metadata in DB
   -> Serve via HMAC-signed URLs:
       GET /api/v1/media/:id/stream?token=...&exp=...
       (Supports Range requests for MP4 and relative HLS segment auth)
```

---

## 4. Watch Together Protocol (BitChord-Inspired)

Adapted from BitChord's NTP-style anchor synchronization:
1. Host creates a room (`POST /api/v1/watch-together/rooms`) -> receives a 6-character uppercase code (e.g., `A7K9P2`).
2. Clients connect to `/api/v1/ws/watch-together?room=CODE&token=JWT`.
3. **Clock Offset Estimation**: Client sends `{"type":"ping","clientMs":...}`; server replies `{"type":"pong","clientMs":...,"serverMs":...}`. Client computes `clockOffset = serverMs - (clientSent + rtt/2)`.
4. **Anchor Playback State**: Server broadcasts:
   ```json
   {
     "type": "state",
     "videoId": "...",
     "sourceType": "own",
     "sourceId": "...",
     "positionMs": 42000,
     "anchorMs": 1765000000000,
     "isPlaying": true,
     "playbackRate": 1.0,
     "hostUserId": "..."
   }
   ```
5. Clients compute target playhead continuously:
   `targetMs = isPlaying ? positionMs + max(0, (Date.now() + clockOffset) - anchorMs) * playbackRate : positionMs`
   and seek only when drift exceeds threshold (e.g., >600ms).

---

## 5. Groq AI Integration Guardrails

- `GROQ_API_KEY` lives exclusively on the Go backend.
- AI features:
  1. **Query Enhancement & NL Search**: Converts conversational prompts into structured search terms and filters.
  2. **Personalized Ranking**: Ranks *only retrieved real video records* using watch history, liked videos, and preferences.
  3. **AI Discovery Assistant**: Interactive chat endpoint returning grounded video suggestions from real search results.
  4. **Video Summaries**: Summarizes *only* supplied/owned transcripts and authorized metadata.
- Strict rule: The backend validates all AI-referenced video IDs against the retrieved result set so the AI can never invent IDs, titles, channels, or URLs.

---

## 6. Database Schema (Supabase PostgreSQL)

Migrations in `backend/migrations/001_init.sql` define all 15 tables:
`profiles`, `user_preferences`, `channels`, `video_categories`, `videos`, `video_sources`, `watch_history`, `playlists`, `playlist_items`, `subscriptions`, `liked_videos`, `watch_later`, `comments`, `watch_sessions`, `watch_session_members`, with foreign keys, performance indexes, and Supabase RLS policies.
