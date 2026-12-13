# TubePlus Repository Audit & YouTube Reference Analysis Report

## 1. Repository Audit Summary

### Updated Architecture (Database-Free)
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS + React Router v7 + TanStack React Query v5 (`frontend/`)
  - Entry & Routing: `frontend/src/App.tsx`, `frontend/src/main.tsx`
  - Contexts & Local Persistence: `AuthContext.tsx`, `ThemeContext.tsx`, `ToastContext.tsx`, `MiniPlayerContext.tsx`, `MediaDiagnosticsContext.tsx`, plus versioned `frontend/src/utils/localStore.ts` (`tubeplus.local.v1`)
  - API Client: `frontend/src/api/client.ts` (supports cookie + Bearer JWT auth, OAuth code exchange, YouTube account & subscriptions feed, search, suggestions, comments, likes/dislikes, local + YouTube playlists, local watch history & watch later, notifications, upload, watch-together WS)
  - Pages: `HomePage`, `WatchPage`, `ShortsPage`, `SearchPage`, `SubscriptionsPage`, `ChannelPage`, `LibraryPage`, `LikedVideosPage`, `ProfilePage`, `SettingsPage`, `DiagnosticsPage`, `AuthCallbackPage`, `PrivacyPolicyPage`, `TermsPage`
  - Capacitor Android: `frontend/capacitor.config.ts`, `frontend/android/`, `frontend/src/native/capacitor.ts`
- **Backend**: Go 1.23 + `chi/v5` + `golang-jwt/v5` (100% database-free, zero `pgx` / SQL migrations) (`backend/`)
  - Entrypoint: `backend/cmd/server/main.go`
  - Packages: `auth` (Google OAuth + AES-256-GCM crypto + JWT claims), `cache`, `config`, `handlers` (including `session_cookies.go` for stateless JWT & encrypted `tubeplus_yt_conn` cookies), `innertube`, `media`, `middleware`, `models`, `recommendations`, `search`, `state` (in-memory `EphemeralStore`), `storage`, `streaming`, `websocket`, `youtube`
  - Tests: `backend/tests/api_test.go`, `complete_platform_test.go`, `platform_fixes_test.go`, `platform_v2_test.go`, `backend/internal/innertube/client_test.go`
- **Deployments (`render.yaml`)**:
  - Frontend static site: `https://tubeplus-frontend.onrender.com`
  - Backend Docker service: `https://tubeplus-backend.onrender.com`

### Baseline & Database Removal Findings
- Removed `backend/migrations/`, `backend/internal/database/`, `internal/discovery/`, `internal/peertube/`, `internal/sources/`, `internal/history/`, `internal/playlists/`, and `github.com/jackc/pgx/v5`.
- Updated `config.Load()` and `GET /api/health` to start cleanly in production without `DATABASE_URL` or Supabase env vars, reporting `"mode": "stateless", "database": "none"`.
- Uploaded YouTube reference archive (`youtube.file.1.09-12-2026.zip`) contains 152 files inside `www.youtube.com/` and sibling captured resource folders (`.html`: 69, `.js`: 40, `.css`: 13, `.jpg`: 11, `.txt`: 6, `.woff2`: 4, `.gif`: 4, `.webmanifest`: 2, `.109575687`: 2, `.png`: 1).

---

## 2. Downloaded YouTube Reference Archive Analysis

Analyzed all captured resources across `www.youtube.com` (153 files) and sibling captured domain directories (`fonts.googleapis.com`, `fonts.gstatic.com`, `i.ytimg.com`, `yt3.ggpht.com`, `www.gstatic.com`, `www.google.com`, `www.google.co.in`, `_DataURI`, `rr2---*.googlevideo.com`, `rr3---*.googlevideo.com`, `ad.doubleclick.net`, `googleads.g.doubleclick.net`, `static.doubleclick.net`, `tpc.googlesyndication.com`), plus full-page desktop reference captures (`www.youtube.com_.png` at `1210x7371`, `www.youtube.com_ (1).png` at `1210x16384`, `youtube.image.png` at `209x148`).

### A. Recursive File Format & Content Inventory

| Path / Group | File Count | Actual Format (by magic bytes / content) | Contents & Purpose |
|---|---:|---|---|
| `index.html` | 1 | HTML document (2.12 MB) | YouTube desktop shell (`<html style="font-size: 62.5%; font-family: Roboto, Arial, sans-serif;" darker-dark-theme dark system-icons>`), Polymer/Wiz config, preloads, inline skeleton markup |
| `manifest.webmanifest` | 1 | Web App Manifest JSON (2.09 KB) | `background_color: "#212121"`, `theme_color: "#FF0033"`, `display: "minimal-ui"`, shortcuts (`/feed/subscriptions`, `/shorts`, `/results`) |
| `yt-desktop-*.js` | 4 | JavaScript (101 B – 856 KB) | Captured bootstrap config (`yt-desktop-config.js`), SPF config, body-width & Polymer ready timing hooks |
| `sw.js`, `ptracking.html`, `generate_204.html` | 3 | JS / `No Content` text placeholders | Service worker & 204 tracking beacons (not reusable in TubePlus) |
| `api/stats/*.html` | 13 | Plain text (`No Content: https://...`) | Captured HTTP 204 telemetry beacon logs (`atr`, `playback`, `qoe`, `watchtime`) — not HTML |
| `api/timedtext*.html` | 2 | JSON (501 B, 26.1 KB) | Captured timedtext caption payload JSON (`wireMagic: "pb3"`) |
| `youtubei/v1/guide.html` | 1 | JSON (108.3 KB) | Captured desktop navigation guide structure (`Home`, `Shorts`, `Subscriptions` channel list with avatars, `You`, `Explore`, `More from YouTube`) |
| `youtubei/v1/player.html`, `att/log.html`, `log_event.html`, `notification/get_unseen_count.html` | 4 | JSON (28 B – 50.6 KB) | Captured InnerTube JSON responses (player metadata, notification unseen count, event/att logs) |
| `s/desktop/f20cf4c8/cssbin/*.css` | 3 | CSS (828 B – 8.5 KB) | `www-main-desktop-home-page-skeleton-2x.css`, `www-main-desktop-watch-page-skeleton-2x.css`, `www-onepick-2x.css` |
| `s/_/ytmainappweb/_/ss/.../*.css` | 1 | CSS (3.22 MB) | Full Polymer/Wiz desktop styling: masthead, guide, mini-guide, searchbox, chipbar, rich-grid, lockup view models, watch-flexy, shorts overlay |
| `s/player/98ec7f09/www-player.css` | 1 | CSS (563.8 KB) | YouTube HTML5 player UI styles |
| `s/desktop/.../jsbin/*.js`, `s/player/.../*.js`, `s/_/ytmainappweb/_/js/...` | 18 | JavaScript (329 B – 8.73 MB) | Minified Polymer/Wiz & player bundles (inspected passively; NOT copied or executed) |
| `fonts.googleapis.com/*.css` | 3 | CSS (2.2 KB – 86.1 KB) | `@font-face` rules for `Roboto`, `Roboto Mono`, `YouTube Sans` / `Google Sans` |
| `fonts.gstatic.com/s/.../*.woff2` | 4 | 3 WOFF2 fonts + 1 `No Content` placeholder | `Roboto` WOFF2 font files (20.5 KB – 43.1 KB) |
| `i.ytimg.com/vi/*/*.jpg` | 8 | 7 ISO-BMFF/AVIF (`ftyp`) + 1 JPEG (`hqdefault.jpg`) | Captured video & Shorts thumbnails (`hq720.jpg`, `oardefault.jpg`, `sardefault.jpg`, `hqdefault.jpg`) |
| `yt3.ggpht.com/*.jpg` | 2 | JPEG images (2.8 KB, 3.5 KB) | Channel avatar circular thumbnails (`s68` and `s88`) |
| `www.gstatic.com/...` | 3 | 2 JS + 1 PNG (`1604 B`) | Cast sender scripts + `favicon_144x144_v2.png` |
| `rr2---*/videoplayback.html`, `rr3---*/videoplayback*.html` | 3 | Binary media/UMP stream segments | Captured `googlevideo.com` binary chunks (not HTML) |
| `_DataURI/*.txt` | 6 | Base64 data URIs (`data:application/json;base64,...`) & `about:blank` | Decoded JSON player/response payloads (`playerResponse`, `streamingData`, `videoDetails`, `captions`, `storyboards`) |
| `ad.doubleclick.net`, `googleads.*`, `static.doubleclick.net`, `tpc.googlesyndication.com`, `www.google.com`, `www.google.co.in`, `ytcs/`, `pcs/` | 14 | GIF pixels (`42 B`), `No Content` text, JSON, JPEG ad | Advertising & analytics captures (excluded from TubePlus) |

### B. Extracted Design System & Layout Measurements

1. **Base Typography & Scale (`index.html`, `css2.css`, main CSS)**
   - Root font: `Roboto, Arial, sans-serif` (`10px` base `62.5%` in YouTube Polymer, mapping `1.4rem = 14px`, `1.6rem = 16px`, `1.2rem = 12px`, `2.0rem = 20px`).
   - Video card title: `16px` (`1.6rem`), weight `500`, line-height `22px` (`1.375`), 2-line clamp.
   - Channel name & metadata row: `14px` (`1.4rem`), weight `400`, line-height `20px`.
   - Thumbnail duration badge: `12px` (`1.2rem`), weight `500`, line-height `18px`, `padding: 0 4px`, `border-radius: 4px`.
   - Category chips: `14px` (`1.4rem`), weight `500`, `height: 32px`, `border-radius: 8px`, `padding: 0 12px`.

2. **Color Tokens (Light & Dark)**
   - **Dark Theme**: Base `#0f0f0f`, Frosted Header `rgba(15, 15, 15, 0.8)` + `backdrop-filter: blur(48px)`, Surface/Pill `#272727`, Pill Hover `#3f3f3f`, Raised Menu `#212121` / `#282828`, Text Primary `#f1f1f1`, Text Secondary `#aaaaaa`, Hairline Border `rgba(255, 255, 255, 0.1)` / `#303030` (search input), Active Chip `#f1f1f1` bg / `#0f0f0f` text, CTA Blue `#3ea6ff`.
   - **Light Theme**: Base `#ffffff`, Frosted Header `rgba(255, 255, 255, 0.9)`, Surface/Pill `#f2f2f2`, Pill Hover `#e5e5e5`, Raised Menu `#ffffff`, Text Primary `#0f0f0f`, Text Secondary `#606060`, Hairline Border `rgba(0, 0, 0, 0.1)`, Search Border `#cccccc`, Search Button `#f8f8f8`, Active Chip `#0f0f0f` bg / `#ffffff` text, CTA Blue `#065fd4`.

3. **Global Shell & Navigation Measurements**
   - **Masthead (`ytd-masthead`)**: `height: 56px`, sticky top, seamless transition (no bottom hairline border under header).
   - **Searchbox (`.ytSearchboxComponent*`)**: `height: 40px`, max-width `~640px` (up to `696px` focused), pill left input `border-radius: 40px 0 0 40px`, `padding: 0 4px 0 16px`, attached search button `width: 64px`, `border-radius: 0 40px 40px 0`, adjacent `40x40` circular Voice Search button, dropdown `border-radius: 12px`.
   - **Expanded Sidebar (`ytd-guide-renderer`)**: `width: 240px`, `padding: 12px`, `1px` section dividers, `40px` tall nav rows (`border-radius: 10px`), `24px` icon-to-label gap; includes Primary (`Home`, `Shorts`, `Subscriptions`), `Subscriptions` channel list (collapsible), `You` (`History`, `Playlists`, `Your videos`, `Watch later`, `Liked videos`, `Downloads`), `Explore`, and `More`.
   - **Mini Sidebar (`ytd-mini-guide-renderer`)**: `width: 72px`, `padding: 0 4px`, shown automatically between `792px` and `1311px` (matching `www.youtube.com_.png` at `1210px`) or when user collapses the sidebar on desktop `>= 1312px`.

4. **Home Grid & Cards (`www.youtube.com_.png` & Skeleton CSS)**
   - **Category Chip Bar (`#home-chips`)**: `height: 56px`, sticky at `top: 56px`, `8px` radius chips, horizontal scroll with left/right gradient fade & arrow controls.
   - **Rich Video Card**: `16:9` thumbnail (`border-radius: 12px`), below thumbnail `mt-3` row with `36x36` circular channel avatar (`mr-3`), 2-line title (`16px font-medium`) + channel name + `views • age` (`14px`), and top-right `⋮` action menu button. **No mobile inline like/comment/bookmark icon strip on desktop cards.**
   - **Shorts Shelf**: `9:16` vertical thumbnails (`border-radius: 12px`), optional `New` pill badge, and **title + view count + `⋮` menu below the thumbnail** (matching `www.youtube.com_.png`).
   - **Watch Page (`ytd-watch-flexy`)**: Primary column + `402px` (`min-width: 300px`) right recommendation sidebar, `24px` top & horizontal margin, `168x94` compact recommendation thumbnails (`border-radius: 8px`), theater/default player support, action pills (`Like/Dislike` joined pill, `Share`, `Save`, `Watch Together`, `Summarize`), rounded metadata description box, and sorted comments thread.

### C. What Cannot Be Determined From the Captured Material
- **Authenticated Write Endpoints & Private Tokens**: Captured `guide.html` and `notification/get_unseen_count.html` reflect a single point-in-time read snapshot; authenticated mutations (like, subscribe, comment post, playlist edit) and private YouTube client signing/attestation (`att/log.html`) are not reusable and must remain routed through TubePlus's own Go backend and authorized YouTube Data API / OAuth.
- **Full Shorts Player & Search Results Page CSS**: The capture originated from the desktop Home + Watch shell; full `/shorts` vertical reel scroller and `/results` filter drawer states are reconstructed using the extracted design system tokens (`--yt-*` palette, typography, lockup patterns, button shapes) and existing TubePlus functionality.
- **Live Server-Side Ranking & Ads**: Ad placements (`adPlacements`, `doubleclick.net`, `googlesyndication`) and proprietary recommendation ranking are intentionally excluded; TubePlus preserves its own authorized YouTube Data API + local feed architecture.
