# YouTube Watch History Import Report

**Date:** 2026-12-20  
**Repository:** `tubeplus` (`main`)

---

## 1. Summary

YouTube watch-history import and Google Takeout history ingestion have been **re-enabled** end-to-end across the TubePlus backend and frontend (previously gated off by `EnableYouTubeHistoryImport = false` / `ENABLE_YOUTUBE_HISTORY_IMPORT = false` in commit `7224a3e` and deferred UI in `2ce29cc`).

Personal Google Takeout archive files (`.zip`, `.json`, `.html`) are **not** committed to git for privacy and repository size reasons. Upload your export directly inside the app under **History -> Import Takeout file**.

---

## 2. Changes Made

### Feature Re-enablement
- [backend/internal/config/features.go](../backend/internal/config/features.go): Set `EnableYouTubeHistoryImport = true`.
- [frontend/src/config/features.ts](../frontend/src/config/features.ts): Set `ENABLE_YOUTUBE_HISTORY_IMPORT = true`.
- [backend/internal/handlers/v3_platform.go](../backend/internal/handlers/v3_platform.go): Removed stale deferred-import `TODO` comment.
- [frontend/src/pages/LibraryPage.tsx](../frontend/src/pages/LibraryPage.tsx):
  - Restored `staleTime: 60_000` on `historyYouTubeSyncQ`.
  - Restored live `api.refreshHistorySync()` invocation in `refreshHistorySyncMutation` when signed in, updating `['history-youtube-status', user?.id]`.
  - Guarded background client-side IndexedDB archive parsing against oversized `.zip` files (`> 40 MB`) alongside `.html`/`.htm` (`> 50 MB`) so mobile browsers do not block or run out of memory after server upload completes.

### Parser Hardening (Localized Timestamps & ZIP Safety)
- [backend/internal/state/takeout.go](../backend/internal/state/takeout.go):
  - Added safe `io.ReaderAt` type assertion in `parseTakeoutZIP` to avoid a panic on non-`ReaderAt` streams.
  - Added explicit `IST` (`+05:30`), `UTC`, `GMT`, and single-digit hour offset normalization (e.g., `GMT+5:30` -> `+05:30`) in `parseTakeoutHTMLTime` / `parseLocalizedTakeoutDate` so Indian and international Google Takeout HTML exports preserve exact UTC watch timestamps.
- [frontend/src/utils/takeoutParser.ts](../frontend/src/utils/takeoutParser.ts):
  - Added matching `IST` -> `GMT+05:30` and single-digit `GMT`/`UTC` offset normalization for client-side HTML parsing.

### Tests Updated
- [backend/tests/takeout_sync_rec_test.go](../backend/tests/takeout_sync_rec_test.go):
  - Updated `TestYouTubeHistoryImportEnabledByDefaultAndFlagGating` to verify the default is now `true` while still exercising the `false` flag gating path (`503` on import/delete/clear, empty `200` on read, `disabled` status with 0 Google API calls).
  - Expanded `TestTakeoutParserJSONAndHTML` to assert `IST` (`2026-12-16T13:18:15Z`) and `GMT+5:30` (`2026-12-15T06:30:00Z`) HTML timestamp conversion.
- [frontend/src/App.test.tsx](../frontend/src/App.test.tsx):
  - Restored end-to-end UI tests for separate **Imported YouTube History** display, wrapped `{ items: [...] }` JSON parsing, `IST` HTML parsing, and YouTube Data API v3 sync-status rendering on `LibraryPage`.

---

## 3. Supported Import Formats & API Endpoints

| Capability | Details |
| --- | --- |
| Supported files | Google Takeout `.json` array, wrapped `{ "items": [...] }` JSON (`tubeplus-watch-history.json`), `watch-history.html`, and `.zip` archives (prefers `tubeplus-watch-history.json` > `watch-history.json` > `watch-history.html`). |
| Limits | 200 MiB streaming upload limit; up to 250,000 deduplicated entries sorted newest-first. |
| Separation | Stored in `importedHistory` separately from native TubePlus playback history (`history`). Users can toggle **Separate** vs **Merge all** on `/history`. |
| Persistence | Backend `runtime_state.json` snapshot (plus Cloudflare R2 `state/runtime_state.json` when R2 env vars are configured) and client-side IndexedDB archive cache (`takeout_history::<scope>`). |
| Endpoints | `POST /api/user/history/import-takeout`, `GET /api/user/history/imports`, `DELETE /api/user/history/imports/{videoId}`, `DELETE /api/user/history/imports`, `GET /api/user/history/youtube-status`, `POST /api/user/history/refresh`. |
| Official YouTube API v3 limit | Google does not expose private YouTube watch history via Data API v3 for general OAuth apps. TubePlus reports `unavailable` honestly when `relatedPlaylists.watchHistory` is missing or empty, and directs users to Google Takeout import. |

---

## 4. Verification Results

| Check | Command | Result |
| --- | --- | --- |
| Backend tests | `go test ./...` | PASS (`backend/tests` in `7.286s`, `internal/innertube` cached) |
| Frontend tests | `npm test -- --run` | PASS (`37 passed (37)`) |
| Frontend production build | `npm run build` (`tsc -b && vite build`) | PASS (`16.31s`) |

---

## 5. How to Import Your Watch History

1. Open the deployed TubePlus app (or local instance) and sign in (or use local IndexedDB guest mode).
2. Navigate to **History** (`/history`).
3. On **Desktop**, click **Import Takeout file** in the right sidebar. On **Mobile**, open the History controls menu and tap **Import Takeout file**.
4. Select your Google Takeout file (e.g., `tubeplus-watch-history-import.zip`, `youtube-watch-history-only.zip`, `takeout-under-25mb.zip`, `watch-history.json`, or `watch-history.html`).
5. TubePlus parses, deduplicates, and displays imported entries under **Imported YouTube History**, separate from native TubePlus playback history, and feeds signals into personalized recommendations.

---

## 6. Deployment Notes

- Pushing to `main` on `https://github.com/vishwamr08/tubeplus.git` updates the repository for connected Render (`render.yaml`: `tubeplus-backend` Docker + `tubeplus-frontend` static) and Vercel (`frontend/vercel.json`) auto-deployments.
- Note: `frontend/dist/assets/index-*.js` and `hls-*.js` remain >500 kB minified (pre-existing Vite chunk-size warning; does not block deployment).
