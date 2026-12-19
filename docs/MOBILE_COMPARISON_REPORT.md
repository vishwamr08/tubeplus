# TubePlus Mobile UI Replication — Visual Comparison & Verification Report

## Scope & Methodology

- **Target reference**: Uploaded YouTube Android mobile screen recording (`WhatsApp Video 2026-12-17 at 9.17.47 PM.mp4`, native resolution `384×850`, contact sheets `Analysis output 1.png` and `Analysis output 1 (1).png`) and `m.youtube.com (4).zip` mobile CSS/DOM resources (documented in [`MOBILE_REFERENCE_SPEC.md`](./MOBILE_REFERENCE_SPEC.md)).
- **Deferred item**: Automatic YouTube watch-history import / API status polling is safely bypassed for this phase (`TODO(deferred-watch-history-import)` added in `LibraryPage.tsx` and `backend/internal/handlers/v3_platform.go`). Existing Takeout parser code, backend endpoints, and stored user data remain intact; TubePlus-native watch history continues recording and displaying normally.
- **Browser capture harness**: Headless Chrome CDP serving built production bundle (`frontend/dist`) at `384×850` with credentialed `Fetch.enable` API fixture interception, checking horizontal overflow (`scrollWidth > innerWidth`), broken images (`naturalWidth === 0`), interactive sheets/tabs, and runtime console exceptions across all 10 screens and 5 mobile viewports.

---

## Screen-by-Screen Comparison (`384×850`)

| Screen | Reference Frame(s) | Captured View | Verification & Visual Alignment |
| --- | --- | --- | --- |
| **1. Home** | `00:02`–`00:07`, `02:08` | `01_home.png`, `12_home_subs_strip.png` | `48px` header with YouTube logo, Notification bell (`9` badge), Search icon (Cast hidden on mobile); `44px` chipbar (`+` custom feed trigger, `Home`, `Subs`, `Music`, `Live`, `Podcasts`, `More`); full-bleed `16:9` thumbnails, 2-line title above `36px` avatar + `@handle` / `▷ views • age` + inline `[Like, Comments, Save, •••]`; edge-to-edge `gap-[2px]` `2×2` Shorts shelf; `Subs` chip displays subscribed channel avatars + `All` link; `48px` 4-slot icon-only bottom navigation. |
| **2. Shorts** | `00:20`–`00:24` | `02_shorts.png`, `13_shorts_comments.png` | Full-height `calc(100dvh - 48px - env(safe-area-inset-bottom))` stage; top bar with `←` back, `Search`, and `•••` horizontal menu (mute toggle moved inside overflow menu matching clean reference top bar); transparent drop-shadowed right rail (Heart, Dislike, Comments, Save, Share, square channel avatar); `@handle` + `Subscribe` pill, 2-line caption, and audio credit overlay; video container shrinks smoothly to `30dvh` above rounded Comments bottom sheet (`13_shorts_comments.png`). |
| **3. Watch Page** | `02:52`–`03:03` | `03_watch.png`, `14_watch_comments.png` | Top `16:9` player with mobile back/settings overlay; title (`2` lines), compact view/age + `...more` trigger; channel row with avatar, name, verified checkmark, formatted subscriber count, and `Subscribe` pill; horizontal pill action row (`Like/Dislike`, `Share`, `Download`, `Save`); Comments preview card opening rounded bottom sheet (`14_watch_comments.png` with `Top`/`Newest` pills); `Up next` + `Autoplay` toggle + chips + full-bleed `16:9` related video cards. |
| **4. Search** | `01:19` | `04_search.png` | Minimal top search bar (`←`, rounded pill query input with clear `×`, Search trigger); horizontal filter chips (`All`, `Shorts`, `Today`, `This week`, ...); full-bleed `16:9` video result cards with avatar + 2-line title + `Channel ▷ views age` + `•••` menu; edge-to-edge channel result card with circular avatar, subscriber count, and handle. |
| **5. Subscriptions** | `02:08`–`02:17` | `05_subs.png` | Sticky mobile header with red `9+` notification badge; hidden desktop title bar; compact filter chips (`All`, `All Channels (3)`); horizontal circular channel strip with clean ring-active `All` circle and subscribed channels (`Vijay Tele...`, `Vj Siddhu...`, `A2D Cha...`); full-bleed `16:9` latest video feed below. |
| **6. Channel** | `00:47`–`00:56` | `06_channel.png`, `15_channel_shorts.png` | Minimal header (`←`, `Search`, `⋮`); `mx-3` rounded channel banner; `72px` circular avatar + bold verified channel name + compact non-truncating `@handle • 28.9M • 151K` mobile metadata (`subscribers` / `videos` on `sm:`); 2-line description + `...more`; full-width `Subscribed` / `Subscribe` pill; underline-active tab bar; full-bleed `For you` video + `Videos` grid; `Shorts` tab with `Latest`/`Popular` sort chips and dense 3-column grid. |
| **7. You / Library** | `01:53` | `07_you.png` | Top bar with `Accounts ⌄` pill on left and Notifications (`9+`), Search, Settings gear on right; profile avatar, display name, handle, equal-width `View channel` (light primary) and `Switch account` (secondary) pills; `History >` + `View all` horizontal `16:9` card strip with red progress bars; `Library` filter chips (`Recents ⌄`, `Downloaded`, `Playlists`, `Courses`) and stacked playlist/folder rows (`Liked videos`, `Downloads`, `Watch later`). |
| **8. History** | `01:28` | `08_history.png`, `13_history_controls.png` | Top header (`← History`, `Search`, `⋮` History controls); full-width `Search watch history` input directly under header; `[All] [Videos] [Shorts]` filter pills; `Recently watched Shorts` shelf; `Today` chronological list with compact `152px` `rounded-[8px]` thumbnails, `▷` view prefix, and clean `•••` overflow menus; `⋮` opens rounded `History controls` BottomSheet (`Pause`, `Clear`, `Refresh watch history`, plus clear note that YouTube watch-history import is temporarily deferred). |
| **9. Downloads** | — | `09_downloads.png` | Top bar (`← Downloads`, `Search`); populated card showing `16:9` thumbnail, video title, channel / quality (`720p`) / size, `Ready for offline playback` status, `Save file`, red `Play Offline`, and delete action. |
| **10. Settings** | `01:57` | `10_settings.png` | Borderless sticky header (`← Settings`); `Account` and `Video and audio preferences` section headings; compact single-line rows (verbose secondary descriptions hidden on `< md`), `22px` icons, `Manage` blue link, right chevrons, and iOS/Android-style toggle switches. |

---

## Multi-Viewport & Runtime Verification

Every target viewport reported zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`) across all tested routes (`/`, `/shorts`, `/watch/yt_cookufinale`, `/search?q=vj`, `/channel/UC_vijaytv`, `/profile`, `/history`, `/downloads`, `/settings`), with `0` broken images (`brokenImgs=0`) and `0` runtime console exceptions:

- `360×800`: `overflow=false`
- `375×812`: `overflow=false`
- `384×850` (primary reference): `overflow=false`
- `390×844`: `overflow=false`
- `412×915`: `overflow=false`
