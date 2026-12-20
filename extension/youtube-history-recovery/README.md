# TubePlus Automatic YouTube History Sync (Manifest V3 v2.0.0)

Fully automatic, local-first YouTube ↔ TubePlus watch history synchronization using **IndexedDB** + **BroadcastChannel** + **MV3 Service Worker** — with **no Google passwords**, **no `cookies` permission**, and **no recurring manual JSON export/import**.

## How Automatic Sync Works (One-Time Setup)
1. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** → select `extension/youtube-history-recovery`.
2. That's it! From then on:
   - Whenever you watch a video on `www.youtube.com/watch?v=*`, `/shorts/*`, `/live/*`, or `m.youtube.com`, `content.js` automatically captures the event (with year-safe timestamp, title, thumbnail, channel, duration, and non-PII account hash) and sends it to `background.js`.
   - Whenever you visit `www.youtube.com/feed/history` or `m.youtube.com/feed/history`, `content.js` automatically scans visible entries, observes dynamically loaded cards, and resumes historical backfill with checkpoints in `chrome.storage.local`.
   - `background.js` immediately pushes new events to **all open TubePlus tabs** via `tubeplus_bridge.js` (`< 1s` target local latency!) — TubePlus writes them straight into **IndexedDB** and updates the UI across every open tab without refreshing!
   - If no TubePlus tab is open, events stay queued in `chrome.storage.local` and flush automatically the instant any TubePlus tab opens (with `chrome.alarms` retries across service-worker suspension and browser restarts).
   - If you sign out or switch YouTube accounts, the extension automatically detects the change and separates events by non-PII `accountKey`.

## Security Guarantees
- Zero `cookies` permission; zero password access; zero bypassing of authentication or access controls.
- Content scripts run **only** on `youtube.com` and explicitly configured TubePlus origins (`localhost:5173/4173`, `127.0.0.1:5173/4173`, `*.vercel.app`, `tubeplus-frontend.onrender.com`).
- Manual **Export Recovery JSON**, **Copy JSON**, **Google Takeout**, and optional **Backend Sync** remain available as fallbacks.

## Android-Compatible Workflow
- Load unpacked in **Kiwi Browser** / **Edge Mobile** on `m.youtube.com`, **OR** use **Export Recovery JSON** / **Google Takeout** inside TubePlus mobile **History**.
