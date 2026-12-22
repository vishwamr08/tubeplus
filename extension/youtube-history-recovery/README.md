# TubePlus Automatic YouTube History Recovery & Sync (MV3 v2.1.0)

Authorized, fully automated recovery and live synchronization of accessible signed-in YouTube watch history into **TubePlus IndexedDB** — with **no manual YouTube History browsing**, **no manual scrolling**, **no repeated sync clicks**, **no `cookies` permission**, and **no passwords**.

## One-Time Setup
1. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** → select `extension/youtube-history-recovery`.
2. Click **Enable Automatic History Recovery** once — either inside the extension popup or inside TubePlus **History**.

## What Happens Automatically After Authorization
1. **Session detection**: Detects whether the browser has an eligible signed-in YouTube session (desktop `www.youtube.com` / `youtube.com` or mobile `m.youtube.com`) without touching cookies or session tokens.
2. **Controlled History tab**: Opens or reuses a **single** background `https://www.youtube.com/feed/history` tab (`active: false`). Never opens duplicate tabs, and closes only tabs opened by the extension itself when finished.
3. **Automated scrolling & pagination**: Navigates accessible historical entries with instant background-safe scrolling, container scrolling, continuation button clicking, and rate-limited retries with backoff.
4. **Extraction & deduplication**: Extracts video IDs, titles, channels, avatars, thumbnails, durations, availability (`available`, `deleted`, `private`, `unavailable`), and year-safe watch timestamps using stable occurrence-based keys (preserving repeated watches while preventing shift duplicates).
5. **IndexedDB ingestion**: Streams delta batches through `tubeplus_bridge.js` directly into TubePlus `tubeplus_watch_history_v2` IndexedDB and updates open TubePlus tabs via `BroadcastChannel`.
6. **Checkpoints & resumption**: Persists per-account checkpoints in `chrome.storage.local` and automatically resumes interrupted recovery across browser restarts, service worker termination, tab closures, and account switches.
7. **Live sync & incremental catch-up**: Continuously captures newly watched videos on `/watch`, `/shorts/*`, and `/live/*` and runs lightweight periodic incremental checks for watches made on other devices.
8. **Honest reporting**: Distinguishes `accessible_complete`, `partial`, `history_paused`, `empty`, `signed_out`, `rate_limited`, and `error` — never falsely reporting 100% recovery when records are inaccessible.

## Known YouTube Restrictions
- Records that YouTube does not expose on `/feed/history` (deleted/private metadata, watches recorded while Watch History was paused, or older entries YouTube stops paginating) cannot be retrieved.
- If YouTube shows a CAPTCHA or rate-limit challenge, recovery pauses safely and never attempts to bypass it.
- Chrome permissions remain strictly limited to `activeTab`, `scripting`, `storage`, `alarms`, `tabs`, and YouTube / TubePlus host origins.

## Manual Fallback
Optional **Export JSON**, **Copy JSON**, **Google Takeout**, and **Backend Sync** remain available under **Advanced & Manual Fallback** for offline migration or non-extension devices.
