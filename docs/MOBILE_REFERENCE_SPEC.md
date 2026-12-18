# TubePlus Mobile UI Reference Specification (384 × 850)

Derived directly from the uploaded YouTube mobile recording (`384 × 850`, 193s) and `m.youtube.com (4).zip` (`ytmweb` C3 CSS + `mweb.css`).

## 1. Global Mobile Design System Tokens (`< 768px`)

- **Reference Viewport**: `384 × 850` (verified across `360×800`, `375×812`, `384×850`, `390×844`, `412×915`)
- **Theme Palette (Dark Primary — Matching Recording)**:
  - Base background: `#0f0f0f` (Shorts stage: `#000000`)
  - Elevated / Sheet background: `#212121`
  - Menu / Popup background: `#282828`
  - Surface / Chip / Pill: `#272727` (`rgba(255, 255, 255, 0.1)`)
  - Active Chip (Standard): `#f1f1f1` bg / `#0f0f0f` text
  - Active Chip (Home Top Tab Bar): `rgba(255, 255, 255, 0.14)` bg / `#ffffff` text (`rounded-full` / `rounded-[8px]`)
  - Text Primary: `#f1f1f1` (`#ffffff` over video)
  - Text Secondary: `#aaaaaa`
  - Hairline Divider: `rgba(255, 255, 255, 0.08)`
  - Brand Red: `#ff0033` (Duration badge live `#cc0000`, notification badge `#cc0000`)
  - Accent Blue: `#3ea6ff`
- **Light Theme Equivalents**:
  - Base `#ffffff`, Surface `#f2f2f2`, Active `#0f0f0f` / `#ffffff`, Text Primary `#0f0f0f`, Secondary `#606060`, Hairline `rgba(0, 0, 0, 0.08)`.
- **Geometry & Dimensions**:
  - Top Header Height: `48px` (`--ytm-header-height: 48px`) + `env(safe-area-inset-top)`
  - Chip Bar Height: `44px` (`h-11`) sticky at `top: 48px`
  - Bottom Navigation Height: `48px` (`--ytm-pivot-height: 48px`) + `env(safe-area-inset-bottom)`
  - Horizontal Content Padding: `12px` (`px-3`), full-bleed (`0px` padding, `0px` radius) for 16:9 feed thumbnails
  - Thumbnail Aspect Ratios: `16:9` (`aspect-video`) for standard videos; `9:16` (`aspect-[9/16]`) for Shorts
  - Channel Avatars: `36px × 36px` (`w-9 h-9`) on feed cards; `72px × 72px` (`w-[72px] h-[72px]`) on Channel & You headers; `24px × 24px` (`w-6 h-6`) in bottom nav
  - Chip Height: `32px` (`h-8`), `border-radius: 8px` (`rounded-full` on Home frosted chip bar), `padding: 0 12px`, `gap: 8px`, `14px` font-medium
  - Bottom Sheet: `border-radius: 16px 16px 0 0`, drag handle `36px × 4px`, backdrop `rgba(0, 0, 0, 0.6)`

## 2. Screen-by-Screen Specification

### Screen 1 — Home (`00:00 - 00:13`, `01:10`, `02:03 - 02:50`, `03:07 - 03:12`)
- **Top Header (`48px`)**: Left YouTube logo mark (`29×20`) + `YouTube` condensed bold wordmark (`20px`). Right: Notifications bell (`22px`) with red `9+` badge + Search icon (`22px`). No Cast icon or profile avatar in mobile top bar.
- **Chip Bar (`44px`, sticky)**: `[+]` square-rounded explore/custom-feed button (`w-9 h-8`), followed by `Home` (active frosted pill), `Subs`, `Music`, `Live`, `Podcasts`, `Gaming`, `News`, `Sports`, `More`.
  - Tapping `Subs` switches inline into the Subscriptions strip + Subscriptions video feed while keeping the Home header and chipbar visible (`02:09`).
  - Tapping `+` opens `"Add a custom feed for any topic or mood"` bottom sheet (`02:21 - 02:23`).
  - Tapping `More` opens the full-screen Explore menu (`Posts`, `Playables`, `Movies & TV`, `Charts`, `Gaming`, `Memberships`, divider, `Premium`, `Studio`, `Music`, `Kids`, `Labs`, `Create`) (`02:18`).
- **Home Feed Video Card (`00:07`, `02:35`, `03:11`)**:
  - Full-bleed `16:9` thumbnail (`rounded-none`), bottom-right `8px` duration badge (`bg-black/80 text-[12px] font-medium px-1.5 rounded-[4px]`) or `#cc0000` `LIVE` badge.
  - Metadata block (`px-3 pt-2.5 pb-4`):
    - **Row 1**: Full-width 2-line video title (`14px` font-medium `leading-[20px] text-[#f1f1f1]`).
    - **Row 2**: Left `36×36` circular avatar + middle 2-line info (`@handle` or channel name `12px #aaaaaa`, `▷ views • age` `12px #aaaaaa`) + right quick-action row (`👍`, `💬`, `🔖`, `⋮` — `18px` outline icons).
- **Shorts Shelf (`00:02`, `00:39`, `02:24`)**:
  - Header: Red Shorts icon + `Shorts` (`18px` bold) + `•••` on right.
  - `2×2` grid (`gap-2 px-3`), `9:16` rounded `8px` cards, bottom dark gradient + 2-line white title (`13px` font-medium, no views), `•••` top-right.
- **Bottom Navigation (`48px`)**:
  - **4 icon-only tabs** (no text labels): `Home`, `Shorts`, `Create (+)`, `You` (user avatar circle).

### Screen 2 — Shorts (`00:14 - 00:35`)
- **Top Overlay**: `←` Back (left), `🔍` Search + `•••` More (right).
- **Video Stage**: Full height (`calc(100dvh - 48px - env(safe-area-inset-bottom))`), `object-cover`, smooth vertical swipe & keyboard/wheel navigation.
- **Right Action Stack**: Clean white icons with drop-shadow (no dark circle pills): Like (`♡` / `👍`) + count, Dislike, Comments + count, Save, Share, Remix/More, Square channel avatar (`36×36 rounded-[6px]`).
- **Bottom-Left Metadata**: `32px` circular avatar + `@handle` + `Subscribe` white pill (`h-7 px-3 rounded-full text-[12px] font-semibold`), 1-2 line title, `🎵 Original sound`.
- **Comments Sheet (`00:23`)**: Video shrinks cleanly to top `32dvh`, rounded bottom sheet fills bottom `68dvh` with drag handle, `Comments <count>`, sort button, `X`, comment list, sticky `"Comment..."` footer.

### Screen 3 — Watch Page (`02:51 - 03:06`)
- **Sticky Player**: Full-bleed `16:9` black stage at `top: 0` (`pt-safe`), controls overlay with `⌄` minimize, Autoplay toggle, Cast, CC, Settings gear (`⚙`), center prev/play/next, bottom time + fullscreen + `#ff0033` progress bar.
- **Metadata (`px-3 pt-3`)**:
  - Title (`18px` bold `leading-[24px]`).
  - Single-line stats (`29K likes • 2.5M views • 6y ago • ...more`, taps open Description BottomSheet).
  - Channel + Actions (`36px` avatar + Channel Name / Subscriber count + `Subscribe`/`Subscribed` pill, horizontal action pills: `👍/👎`, `Share`, `Download`, `Save`).
  - Comments teaser card (`bg-[#272727] rounded-xl p-3`: `Comments <count>` + top comment/composer teaser -> opens Comments BottomSheet directly below sticky player).
  - Related Videos (`02:58 - 03:06`): Filter chips (`All`, `From <Channel>`, `<Category>`, `Related`) + **full-width `16:9` stacked cards on mobile** (`compact` 168×94 sidebar on `lg:`).
  - Player Settings BottomSheet (`03:03`): `Quality`, `Playback speed`, `Captions`, `Lock screen`, `Picture-in-Picture` / `More`.

### Screen 4 — Search (`01:12 - 01:21`)
- **Header (`48px`)**: `←` back + `#272727` rounded pill input (`Search YouTube`) + mic / search button.
- **Initial State**: Recent searches with clock icon, query text, remove button.
- **Results**: Horizontal filter chips (`All`, `Shorts`, `Today`, `This week`, `Recently uploaded`, `Videos`, `Channels`, `Filters`), full-width `16:9` stacked video results, Channel result card (`64px` avatar + name + handle/subs + `Subscribed`/`View Channel`), Shorts shelf.

### Screen 5 — Subscriptions (`02:09 - 02:10` & `/subscriptions`)
- **Mobile layout**: Clean horizontal subscribed-channels avatar strip (`56px` circles with channel name + `All` pill) + filter chips (`All`, `Today`, `Videos`, `Shorts`, `Channels`) + full-width `16:9` video feed (no cluttered desktop sort/search bar on mobile; channel directory & search accessible via `Channels` chip / `All` modal).

### Screen 6 — Channel (`00:46 - 01:09`)
- **Top Bar (`48px`)**: `←` back (left), `🔍` Search + `•••` Share/More (right).
- **Header**: `mx-3 rounded-xl aspect-[4.5/1]` banner, `72px` circular avatar + Channel Name (`22px` bold + verified) + `@handle • subs • videos`, 2-line bio + `...more`, full-width `Subscribe`/`Subscribed` pill.
- **Tabs**: `Home`, `Videos`, `Shorts`, `Live`, `Podcasts`, `Playlists`, `About`.
- **Videos tab**: `Latest`, `Popular`, `Oldest` chips + **compact horizontal rows** (`152×86` rounded-lg thumb + 2-line title + views/age + `•••`).
- **Shorts tab**: `Latest`, `Popular` chips + **3-column edge-to-edge dense grid** (`gap-[2px]`) with bottom-left view count.

### Screen 7 — You / Library (`01:22 - 01:26`, `01:41`, `01:53`)
- **Top Bar (`48px`)**: `[Accounts v]` pill (left); Bell (`9+`), Search (`🔍`), Settings (`⚙`) (right).
- **Profile**: `64px` circular avatar + Name (`22px` bold) + `@handle` + dual pills (`View channel` white pill, `Switch account` dark pill).
- **History strip**: `History >` + `View all` pill + horizontal `152px` wide `16:9` cards.
- **Library section**: Filter chips (`Recents v`, `Downloaded`, `Playlists`, `Courses`, `Watch later`) + stacked-lip `152px` thumbnail rows (`Liked videos`, `Your videos`, playlists, `Downloads`, `Watch later`).

### Screen 8 — History (`01:27 - 01:35`)
- **Top Bar (`48px`)**: `← History` (left); Search (`🔍`) + `⋮` More (right, opens bottom sheet for `Pause watch history`, `Clear all watch history`, `Import Takeout`, sync info).
- **Search bar**: `"Search watch history"` directly below header.
- **Filter chips**: `All`, `Videos`, `Shorts`, `Music`.
- **Content**: `Today`, `Yesterday`, `This week`, `Older` date groups immediately visible with compact horizontal rows (`152×86` rounded-lg thumb + title + channel + views + `⋮`) and Shorts strip!

### Screen 9 — Downloads
- Clean mobile header (`← Downloads`, Search, `⋮`), concise storage bar, compact `152×86` offline video list with status, size, `Play Offline`, `Save file`, pause/resume, delete.

### Screen 10 — Settings (`01:55 - 02:00`)
- **Top Bar (`48px`)**: `← Settings`.
- Clean flat grouped list (`Account`, `Video and audio preferences`, `Help and policy`) with `22px` outline left icons, `15px` labels, minimal noise.
