# TUBEPLUS — MASTER REPOSITORY AUDIT

**Scope:** Complete pre-repair architectural, API, database, security, playback, and YouTube-only product compliance audit of `vishwamr08/tubeplus`.  
**Audited State:** Commit `1760c99` (prior to YouTube-only platform repair).

---

## 1. Existing Repository Architecture

- **Frontend (`frontend/src/`):** React 19, TypeScript 5.7, Vite 6 (`:5173` dev proxy `/api` -> `127.0.0.1:8080`), Tailwind CSS 3, React Query, `react-router-dom` v7, `hls.js`.
  - Pages: `HomePage`, `SearchPage`, `WatchPage`, `ChannelPage`, `SubscriptionsPage`, `LibraryPage`, `ProfilePage`, `ShortsPage`, `DiagnosticsPage`, `AuthCallbackPage`.
  - Key components: `Header`, `Sidebar`, `VideoCard`, `VideoPlayer`, `WatchTogetherPanel`, `UploadModal`, `SaveToPlaylistModal`, `AIDiscoveryModal`, `AuthModal`, `MiniPlayerDock`.
- **Backend (`backend/`):** Go 1.23 (`chi/v5` on `/api` & `/api/v1`), `cmd/server/main.go`.
  - Packages: `config`, `auth`, `middleware`, `database` (`Store`, `MemoryStore`, `PostgresStore`), `youtube`, `peertube`, `sources` (Archive/Wikimedia), `discovery`, `search`, `recommendations`, `media`, `streaming`, `storage` (`LocalStorage`/`S3Storage`), `playlists`, `history`, `websocket`.
- **Database & Migrations (`backend/migrations/`):**
  - `001_init.sql` (15 core tables + RLS + indexes)
  - `002_platform_v2.sql` (`google_sub`, `auth_provider`, multi-source CHECK constraints, `youtube_connections`, `source_sync_status`)
  - `003_complete_platform.sql` (`profiles.bio`, privacy/notify prefs, `video_reactions`, `comment_likes`, `notifications`, `search_history`, `password_resets`)
- **CI & Deployment:** `.github/workflows/ci.yml` (`ubuntu-latest`, Go 1.23 + FFmpeg + Node 22), `.devcontainer/` (Codespaces Go 1.23 + Node 22 + FFmpeg), `backend/Dockerfile`, `render.yaml`, `frontend/vercel.json`.

---

## 2. Critical Findings & Root Causes

### A. Core Product Non-Compliance (Non-YouTube Sources Mixed Everywhere)
1. **`MemoryStore.seed()` (`backend/internal/database/memory.go:93-204`):** Hardcodes `"TubePlus Open Cinema"` seeded videos (`Big Buck Bunny`, `Sintel`, `Elephants Dream` on `archive.org`). These appear on Home, Search, and Related feeds.
2. **Home Feed (`backend/internal/handlers/handlers.go:232-310`):** Fetches PeerTube trending alongside YouTube and ranks `SourceOwn` and `PeerTube`/`Archive`/`Wikimedia` **above** YouTube. Never fetches YouTube videos by selected category or supports real `nextPageToken` discovery pagination.
3. **Unified Search (`backend/internal/search/service.go:70-266`):** Queries PeerTube, Internet Archive, Wikimedia, and `Own` uploads mixed with YouTube, ignores `YouTube` API errors silently, ignores `Sort`/`Duration` when `SearchPage` routes `source=youtube` to `/api/youtube/search`, and mixes duplicate results on pagination.
4. **External Integrations Still Active (`cmd/server/main.go`, `discovery/scheduler.go`):** PeerTube, Archive, and Wikimedia background syncers still hydrate non-YouTube records into the DB and appear in UI source selectors (`HomePage.tsx`, `SearchPage.tsx`, `ProfilePage.tsx`, `VideoCard.tsx`).

### B. YouTube Data API v3 Integration Gaps (`backend/internal/youtube/client.go`, `handlers/google_platform.go`)
1. **Missing `YouTubeSearchService` separation:** Search orchestration, caching, quota cooldown, filter validation, and video enrichment live across `youtube.Client`, `search.Service`, and `handlers.YouTubeSearch`.
2. **Broken Category Filter on YouTube Search (`SearchPage.tsx` -> `google_platform.go` -> `youtube/client.go:165`):** `SearchPage` passes human strings (`"Education"`, `"Music"`) as YouTube `videoCategoryId`, which YouTube Data API v3 rejects with **HTTP 400 Bad Request** because numeric IDs (`"27"`, `"10"`, etc.) are required.
3. **Missing Supported YouTube Filters:** `youtube.Client.Search` does not pass `order` (`relevance`, `date`, `viewCount`, `rating`), `videoDuration` (`any`, `short`, `medium`, `long`), `publishedAfter` (upload date range), or `videoEmbeddable=true`!
4. **Pagination Reset / Accumulation Bug (`SearchPage.tsx:287-300`):** Clicking "Next page" replaces page 1 items or relies on `useQuery` per page without a clean "Load More" + infinite scroll accumulator that resets on query/filter change and prevents duplicate video IDs.
5. **Categories Missing `Sports` and `News`:** `HomePage.tsx` and `MemoryStore.seed()` lack `Sports` and `News` category navigation required for the YouTube-only home page.

### C. Playback & Watch Page Defects (`frontend/src/components/VideoPlayer.tsx`, `WatchPage.tsx`)
1. **Unnecessary Mixed-Provider Playback Logic:** `VideoPlayer.tsx` interleaves PeerTube embed/fallback & WebAudio/CORS fallback toggles with YouTube playback.
2. **YouTube IFrame Lifecycle & Controls (`VideoPlayer.tsx:275-441`):**
   - `window.YT.Player` controls (Mute/Unmute/Volume/Fullscreen/Seek/CurrentTime) are partially omitted from custom controls or disabled cleanly on YouTube mode, and `suppressSyncEmitRef` swallows `setPlaying` local state updates (`VideoPlayer.tsx:340`).
   - Needs clean IFrame initialization, mute/volume/play/pause/seek/playbackRate/fullscreen state tracking, keyboard shortcuts, clear YouTube error messages (`2`, `5`, `100`, `101`, `150`), and `"Watch on YouTube"` link when embedding is disabled.
3. **Related Videos (`handlers.go:433`):** `GetRelated` pulls `Store.ListVideos()` (which mixes non-YouTube items) rather than related YouTube videos (or YouTube search by video tags/title/category).
4. **WatchPage Watch-Later State Desync (`WatchPage.tsx:125`):** `watchLaterMutation` doesn't invalidate `['video', id]` or `['watch-later']`, keeping the UI button stale after toggling.

### D. Database Schema, SQL & Storage Defects
1. **`videos_status_check` Constraint Failure (`001_init.sql:74` vs `v3_store.go:607`):** SQL constrains `status IN ('processing', 'ready', 'failed')`, rejecting Creator Studio `'draft'` saves. Also `UpdateVideoMetadata` ignores `category` in SQL (`v3_store.go:610-619`).
2. **`source_type` Constraints (`002_platform_v2.sql`):** Allows `'peertube'`, `'archive'`, `'wikimedia'`; existing rows stay intact cleanly, while application discovery only surfaces `'youtube'` (external) and `'own'` (private/creator uploads separated from YouTube search).
3. **`PostgresStore` Divergences (`postgres.go`):**
   - `ListVideos` hardcodes `LIMIT 100`, silently dropping older videos on Home, Channel pages, and Subscriptions feeds.
   - `RecordWatchHistory` never increments `videos.views_count`.
   - `ListComments` doesn't populate `likedByMe` on either `MemoryStore` or `PostgresStore`.
   - `PrivacyShowSubscriptions` default mismatch (`FALSE` in Go `GetUserPreferences` vs `TRUE` in SQL).
4. **R2/S3 Cloud Storage Streaming Disconnect (`handlers.go:1019-1104`):** `StreamMedia`, `StreamHLS`, and `ServeThumb` only read local `./storage` files and never redirect/stream from `ObjStorage` (`S3Storage.PresignedGetURL` / `GetBytes`). `DeleteUserVideo` also orphans files on disk/R2.
5. **Notification & Privacy Toggles Unenforced:** `AddComment`, `ToggleSubscribe`, `UploadMedia`, and `GetChannel` ignore `user_preferences` flags (`notify_*`, `privacy_*`).
6. **Upload Modal UX (`UploadModal.tsx:136`):** Exposes `"Publish as Short (vertical)"` checkbox even though Shorts must remain `NOT IMPLEMENTED`.

### E. Watch Together & AI Discovery Gaps
1. **Watch Together (`WatchPage.tsx` / `WatchTogetherPanel.tsx`):** Creating a room doesn't sync `?room=CODE` into the browser URL (`initialRoom` stays `""` for `onSyncRemoteVideo` / reloads), and host `createWatchRoom` needs smooth state sync.
2. **AI Discovery (`recommendations/groq.go`, `handlers.go:943`):** `AIAssistant` must ground results strictly against real **YouTube-only** retrieved search results (`YouTubeSearchService`) so AI never recommends non-YouTube providers or invents video IDs.

### F. Environment & Credential Reality
- `.env` currently populates **`YOUTUBE_API_KEY`** only.
- Missing in `.env`: `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GROQ_API_KEY`, `R2_*`, `JWT_SECRET`, `MEDIA_SIGNING_SECRET`.
- Missing `DATABASE_URL` causes local runs to use `MemoryStore`; missing `GOOGLE_CLIENT_ID`/`SECRET` disables Google login & YouTube OAuth connect; missing `R2_*` stores uploads locally (`./storage`).

---

## 3. Execution Roadmap (Proceeding Immediately)
- **Phase A:** DB migration `004_youtube_only_fixes.sql`, `PostgresStore` + `MemoryStore` fixes (remove Open Cinema seeds, view counts, draft status constraint, category update, comment `likedByMe`, remove `LIMIT 100`, privacy/notification preference enforcement, test cleanup).
- **Phase B:** Dedicated `YouTubeSearchService`, full YouTube Data API v3 filters (`order`, `videoDuration`, `publishedAfter`, numeric `videoCategoryId`, `videoEmbeddable=true`, `nextPageToken`/`prevPageToken`), YouTube-only Home feed (`Technology`, `Education`, `Gaming`, `Music`, `Entertainment`, `Science`, `Sports`, `News`, trending, recently published, popular, personalized ranking), duplicate-free pagination + infinite scroll UI.
- **Phase C:** WatchPage & `VideoPlayer.tsx` focused on official **YouTube IFrame Player API** (Play/Pause/Mute/Volume/Seek/Fullscreen/Keyboard shortcuts, error codes + Watch on YouTube fallback) + clean HTML5/HLS path exclusively for TubePlus-native `/api/media/` uploads; related YouTube videos; Watch Later/Reactions state sync.
- **Phase D–F:** Creator Studio upload/edit/delete + R2/S3 `ObjStorage` streaming & presigned URLs (`StreamMedia`, `StreamHLS`, `ServeThumb`) + upload progress (`XMLHttpRequest` progress bar in `UploadModal`), Notifications preference checks, Playlists/History/Subscriptions UI clarity.
- **Phase G:** Watch Together URL sync + YouTube-grounded AI Discovery + comprehensive Go (`go test -race ./...`) & Vitest suites + live browser check + final reports (`TUBEPLUS_IMPLEMENTATION_REPORT.md`, `TUBEPLUS_TEST_REPORT.md`, `TUBEPLUS_DEPLOYMENT_GUIDE.md`).
