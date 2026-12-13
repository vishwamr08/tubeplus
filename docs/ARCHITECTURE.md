# TubePlus System Architecture

TubePlus is a full-stack, **database-free**, AI-assisted video discovery and streaming platform combining a YouTube-inspired React interface with a stateless modular Go backend, authorized YouTube Data API v3 + InnerTube discovery integrations, an independent FFmpeg/HLS streaming pipeline, Groq AI discovery, Watch Together synchronization, and versioned browser `localStorage` persistence for local-only preferences and queues.

---

## 1. High-Level Component Diagram

```
| **Frontend + LocalStore** | `frontend/src/utils/localStore.ts` | Versioned `localStorage` (`tubeplus.local.v1`) | Watch history, watch later, local playlists, search history, sidebar state |
| **Go Stateless Backend** | `backend/internal/state` + `handlers/session_cookies.go` | In-memory `EphemeralStore` + AES-256-GCM HttpOnly cookies (`tubeplus_yt_conn`) | Signed JWT identity claims & encrypted YouTube OAuth cookie across restarts |
| **YouTube Data API v3 + IFrame** | `youtube` + `innertube` | `YOUTUBE_API_KEY` + Google OAuth | Authorized YouTube search, videos, shorts, channels, subscriptions, liked videos |
| **Own Creator Library** | `media` + `streaming` + `storage` | Local disk or optional R2/S3 | Signed `/api/media/:id/stream` (HLS `.m3u8` / MP4) |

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

## 6. Database-Free Persistence & Cookie Model

TubePlus intentionally operates **without any external SQL database**:
- **Server Runtime State**: `backend/internal/state/EphemeralStore` holds ephemeral runtime metadata in RAM alongside `cache.Cache` TTL caches (`YOUTUBE_API_KEY`, InnerTube, OAuth states).
- **Stateless Auth & YouTube OAuth**: User sessions use HS256 JWT (`tubeplus_token`) embedding profile claims (`DisplayName`, `AvatarURL`, `GoogleSub`, `AuthProvider`), while connected YouTube OAuth tokens are encrypted via AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) inside an HttpOnly cookie (`tubeplus_yt_conn`).
- **Local-Only Browser Storage**: Watch history, Watch later, local playlists, search history, theme, and sidebar state live in `frontend/src/utils/localStore.ts` (`tubeplus.local.v1`) without storing any OAuth tokens or secrets, clearly distinguished in the UI from YouTube account data fetched live via Google OAuth.
