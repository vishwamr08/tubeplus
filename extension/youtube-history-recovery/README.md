# TubePlus YouTube Watch History Recovery Extension (Manifest V3)

User-authorized Chrome extension for recovering accessible watch history from your open YouTube History page (`https://www.youtube.com/feed/history` or `https://m.youtube.com/feed/history`) — with **no Google passwords**, **no `cookies` permission**, and **no session cookie export**.

## Security Guarantees
- Minimal Manifest V3 permissions: `activeTab`, `scripting`, `storage`.
- Explicitly requires checking the authorization box before reading visible DOM elements.
- Extraction and TubePlus sync are completely separate: you can **Export Recovery JSON** completely offline, or optionally sync batches to TubePlus using your TubePlus JWT sync token.
- Never fabricates exact watch timestamps: when YouTube's DOM only provides a section heading (e.g. `Today`, `Dec 16, 2026`), `timestampPrecision` is marked `date` or `section`.

## Install (Desktop Chrome / Edge / Brave)
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `extension/youtube-history-recovery`.
4. Open `https://www.youtube.com/feed/history` while signed into your own YouTube account.
5. Click the **TubePlus History Recovery** extension icon, check the authorization box, and click **Start / Resume**.
6. Either click **Export Recovery JSON** (then upload on TubePlus **History → Recovery JSON**), or paste your TubePlus Sync Token (from TubePlus **History**) and click **Sync Batches to TubePlus**.

## Android-Compatible Workflow
- Use **Kiwi Browser** / **Edge Mobile** (where unpacked/Chromium extensions are supported) with `m.youtube.com/feed/history`, **OR** export on desktop and upload the Recovery JSON file inside TubePlus Android/mobile **History**.
- For complete multi-year history with exact second-level timestamps, **Google Takeout (`watch-history.json` / `watch-history.html` / `.zip`)** remains supported directly on TubePlus **History**.
