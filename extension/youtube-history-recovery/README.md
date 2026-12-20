# TubePlus YouTube Watch History Recovery Extension (Manifest V3)

Seamless, one-click Chrome extension for recovering accessible watch history from your open YouTube History page (`https://www.youtube.com/feed/history` or `https://m.youtube.com/feed/history`) — with **no Google passwords**, **no `cookies` permission**, and **no session cookie export**.

## Security Guarantees
- Minimal Manifest V3 permissions: `activeTab`, `scripting`, `storage`.
- Extraction starts **only** when you click **Start / Resume** on your active YouTube History tab — it never silently scans other websites or browser tabs.
- Extraction and TubePlus sync remain cleanly separated: **Export Recovery JSON** works completely offline; optional batched sync uses only your TubePlus JWT sync token.
- Never fabricates exact watch timestamps: when YouTube's DOM only provides a section heading (e.g. `Today`, `Dec 16, 2026`), `timestampPrecision` is recorded as `date` or `section`.

## Install (Desktop Chrome / Edge / Brave)
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `extension/youtube-history-recovery`.
4. Open `https://www.youtube.com/feed/history` (or `https://m.youtube.com/feed/history`) while signed into your YouTube account.
5. Click the **TubePlus History Recovery** extension icon and press **Start / Resume**.
   - Extraction begins immediately, auto-detects desktop vs mobile YouTube, scrolls to load additional history, preserves repeated views, saves checkpoints to `chrome.storage.local`, and shows live counters.
   - Use **Pause** / **Start / Resume** / **Stop** at any time without losing captured records.
6. Choose your output:
   - **Offline / Android:** Click **Export Recovery JSON**, then upload on TubePlus **History → Import Recovery JSON**.
   - **TubePlus Sync:** Paste your Backend URL and TubePlus Sync Token (from TubePlus **History → Copy Sync Token for Extension**) and click **Sync Batches to TubePlus**. Once configured, **Auto-sync to TubePlus after extraction finishes** automatically syncs future completed runs (toggleable in the popup).

## Troubleshooting
- **"Open https://www.youtube.com/feed/history..."** — Switch to an active YouTube Watch History tab before clicking **Start / Resume**.
- **"You appear to be signed out of YouTube..."** — Sign in to Google/YouTube on that tab and click **Start / Resume** again.
- **"TubePlus token rejected (401)"** — Copy a fresh TubePlus Sync Token from **History** and re-sync.

## Android-Compatible Workflow
- Use **Kiwi Browser** / **Edge Mobile** (where unpacked Chromium extensions are supported) on `m.youtube.com/feed/history`, **OR** export Recovery JSON on desktop and upload it in TubePlus Android/mobile **History**.
- For complete multi-year history with exact second-level timestamps, **Google Takeout (`watch-history.json` / `watch-history.html` / `.zip`)** remains supported directly on TubePlus **History**.
