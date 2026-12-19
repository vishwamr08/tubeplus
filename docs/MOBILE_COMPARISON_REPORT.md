# TubePlus Mobile UI Replication — Visual Comparison & Verification Report

## Scope & Methodology

- **Baseline Commit**: `4992e4d`
- **Reference Specification**: [`MOBILE_REFERENCE_SPEC.md`](./MOBILE_REFERENCE_SPEC.md) (derived from the YouTube mobile recording `384×850` and `m.youtube.com (4).zip` mobile CSS/DOM resources).
  - *Honest note*: The raw `.mp4` recording, extracted contact sheet PNGs, and `m.youtube.com (4).zip` archive were not present inside this repository workspace (`Downloads` outside the workspace is restricted in the sandbox). Visual regression overlays and pixel-difference heatmaps were generated objectively between the `4992e4d` baseline capture and the updated build across all 25 captured mobile states (`384×850` @ 2x DPR) using headless Chrome CDP and a pure-Node PNG diff/overlay pipeline.
- **Safety Flags**: Both YouTube watch-history import flags remain strictly disabled:
  - `ENABLE_YOUTUBE_HISTORY_IMPORT = false` (`frontend/src/config/features.ts`)
  - `EnableYouTubeHistoryImport = false` (`backend/internal/config/features.go`)

---

## Key Defects Discovered & Fixed

| Area | Baseline Defect (`4992e4d`) | Fix Applied | Verified Diff (`384×850`) |
| --- | --- | --- | --- |
| **VideoActionMenu Portal** | Rendered inside `<main className="isolate">`, so `MobileBottomNav` (`z-40`) sat on top of the sheet and clipped `"Cancel"`. | Portaled mobile bottom sheet to `document.body` (`z-[75]`/`z-[80]`) using a single viewport-aware DOM tree (zero duplicate nodes). | `06_video_menu.png`: `9.85%` pixels changed; full sheet & `"Cancel"` float above bottom nav. |
| **Home `More` Explore Drawer** | Rendered `position: fixed` inside `yt-frosted-header` (`backdrop-filter: blur(48px)`), which created a `44px` containing block and made the drawer invisible. | Portaled full-screen Explore drawer directly to `document.body` (`z-[65]`). | `04_home_more_menu.png`: `55.68%` pixels changed; full drawer visible. |
| **BottomSheet Title** | Single-line `truncate` clipped `"Add a custom feed for any topic ..."`. | Changed title to `line-clamp-2` (`17px sm:text-[18px]`). | `05_home_custom_sheet.png`: `2.80%` pixels changed; full title legible. |
| **Watch Sheets Offset & Copy** | `topOffsetClass` missed the `h-10` (`40px`) mobile header above the `16:9` player, overlapping the bottom `40px` of video; showed `"1 replies"`, `"3+"` false plus, missing likes count, and early-truncated `"From Vijay Tel..."`. | Updated `topOffsetClass` to `top-[calc(56.25vw+40px+env(safe-area-inset-top))]`; fixed singular/plural `reply`/`replies`; gated `+` on `hasNextPage`; widened channel chip `max-w-[260px]`; added likes count to mobile stats row; enlarged Autoplay label tap area. | `10_watch.png`: `6.77%`, `11_watch_comments.png`: `11.33%`, `12_watch_desc.png`: `21.65%` pixels changed. |
| **Shorts Mobile Rail** | Dislike action was `hidden md:flex` on mobile. | Exposed clean drop-shadowed Dislike icon on mobile right rail (`gap-2`). | `08_shorts.png`: `0.68%` pixels changed. |
| **Shorts Loading Skeleton** | Floating bordered rounded card on mobile. | Full-bleed edge-to-edge black stage skeleton on `< md`. | Code verified (`LoadingSkeleton.tsx`). |
| **Search Page** | `Filters` button scrolled off-screen; Playlist card rendered above Video #1; mobile filter sheet trapped in `<main className="isolate">`; `Clear search` button `24×24`. | Pinned `Filters` icon outside chip scroll container; reordered results (Video #1 → Channel → Shorts → Playlists → Videos); portaled single-DOM mobile filter sheet to `document.body`; enlarged `Clear search` button to `w-8 h-8`. | `14_search_results.png`: `61.54%` pixels changed. |
| **Subscriptions** | Duplicate `"All"` label + double offset ring; no mobile channel search inside `All Channels`. | Replaced circle label with `LayoutGrid` icon (`aria-label="Show uploads from every subscription"`); added mobile channel filter input inside `All Channels`. | `15_subs.png`: `0.26%`, `16_subs_channels.png`: `25.56%` pixels changed. |
| **History** | Giant `2×2` Shorts grid pushed `"Today"` watch history rows completely off-screen above the fold. | Added reusable `layout="strip"` to `ShortsShelf` for a compact horizontal `122px` Shorts strip inside History so `"Today"` rows appear immediately above the fold. | `21_history.png`: `44.59%` pixels changed. |
| **Downloads** | Missing storage usage summary bar; small `w-28` thumb inside heavy card; single-line truncated title. | Added storage usage bar (`usedBytes` / `availableBytes` / file count) and upgraded to borderless `152×86` rounded-lg cards with duration badge and `line-clamp-2` title. | `23_downloads.png`: `9.09%` pixels changed. |
| **Header, You, Liked, Settings, Design Tokens** | `YouTube Home` link height `28px`; bell `9+` badge overlapped rim; `ShortsCard` `•••` button `28px`; inconsistent stacked-lip heights & divider opacities; `Cast` icon in mobile `Liked videos` header; duplicate `UserCircle` icon in `Settings`. | Bumped header logo link to `min-h-[40px]`; aligned `9+` badges with `ring-[1.5px]`; raised `yt-frosted-header` opacity (`0.94` dark / `0.96` light); added `--ytm-divider` token; unified `PlaylistCard` & `ProfilePage` stacked lips (`mx-2.5 h-[3px]`); enlarged `ShortsCard` mobile `•••` target to `w-8 h-8` & `ProfilePage` remove button to `w-7 h-7`; removed mobile `Cast` icon on `Liked videos`; gave `Connected account & sync` a `RefreshCw` icon. | `01_home.png`: `0.07%`, `02_home_scrolled.png`: `0.32%`, `20_you.png`: `0.08%`, `24_liked.png`: `0.04%`, `25_settings.png`: `0.07%`. |

---

## Multi-Viewport, Performance & Test Results

- **Viewports tested** (`overflow = false`, `brokenImgs = 0`, `consoleErrors = 0` on every route):
  - `360×800`, `375×812`, `384×850`, `390×844`, `412×915`, `430×932` across `/`, `/shorts`, `/watch/yt_cookufinale`, `/search?q=vijay`, `/subscriptions`, `/channel/UC_vijaytv`, `/profile`, `/history`, `/downloads`, `/settings`.
- **SPA Tab Navigation Timing (`384×850`, 3 trials each, 2× `rAF` commit)**:
  - `Shorts`: `[15.4, 26.9, 29.6] ms`
  - `You`: `[53.9, 18.0, 17.5] ms`
  - `Home`: `[28.6, 21.1, 7.6] ms`
- **Frontend Tests**: `37 / 37 passed` (`npm --prefix frontend run test`)
- **Backend Tests**: `go -C backend test ./...` — all packages passed (`internal/innertube`, `tests`).
- **Production Build**: `tsc -b && vite build` passed cleanly (`index-B8pyj6Yn.js`, `index-DhmwUxD1.css`).
