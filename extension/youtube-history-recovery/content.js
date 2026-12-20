/* TubePlus Watch History Recovery - Content Script (Manifest V3)
 * Runs ONLY after explicit user authorization in the extension popup.
 * Reads ONLY visible DOM elements on the user's open youtube.com/feed/history tab.
 * Does NOT access document.cookie, passwords, or private session credentials.
 */
(() => {
  const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
  if (window.__tubeplusRecoveryLoaded) return;
  window.__tubeplusRecoveryLoaded = true;

  let running = false;
  let paused = false;
  let stopRequested = false;

  function extractVideoId(rawUrl) {
    if (!rawUrl) return '';
    try {
      const u = new URL(rawUrl, location.origin);
      if (u.searchParams.get('v')) return u.searchParams.get('v').trim();
      const parts = u.pathname.split('/').filter(Boolean);
      if (['shorts', 'live', 'embed', 'v'].includes(parts[0]) && parts[1]) {
        return parts[1].trim();
      }
      if (u.hostname.includes('youtu.be') && parts[0]) return parts[0].trim();
    } catch {
      // ignore invalid URL
    }
    return '';
  }

  function detectAvailability(videoId, title, extraText) {
    const combined = `${title || ''} ${extraText || ''}`.toLowerCase();
    if (combined.includes('[deleted video]') || combined.includes('deleted video')) return 'deleted';
    if (combined.includes('[private video]') || combined.includes('private video')) return 'private';
    if (combined.includes('video unavailable') || combined.includes('no longer available') || !videoId) return 'unavailable';
    return 'available';
  }

  function parseSectionDateIso(label) {
    const raw = (label || '').trim();
    if (!raw) return { iso: '', precision: 'unknown' };
    const lower = raw.toLowerCase();
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (lower === 'today') {
      return { iso: startToday.toISOString(), precision: 'date' };
    }
    if (lower === 'yesterday') {
      const d = new Date(startToday.getTime() - 86400000);
      return { iso: d.toISOString(), precision: 'date' };
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return { iso: new Date(parsed).toISOString(), precision: 'date' };
    }
    return { iso: '', precision: 'section' };
  }

  function makeEventKey(videoId, dateLabel, sectionIdx, itemIdx, title) {
    return `${dateLabel || 'unknown'}::s${sectionIdx}::i${itemIdx}::${videoId || title || 'empty'}`;
  }

  function scanHistoryDom() {
    const events = [];
    const sections = document.querySelectorAll('ytd-item-section-renderer, ytm-item-section-renderer');

    const extractFromCard = (card, dateLabel, sIdx, iIdx) => {
      const linkEl = card.querySelector('a#video-title, a#thumbnail, a.media-item-thumbnail-container, a[href*="/watch?v="], a[href*="/shorts/"]');
      const href = linkEl ? linkEl.getAttribute('href') || '' : '';
      const fullUrl = href ? new URL(href, location.origin).href : '';
      const videoId = extractVideoId(fullUrl);
      const titleEl = card.querySelector('#video-title, h3, h4, .media-item-headline');
      const title = (titleEl?.textContent || linkEl?.getAttribute('title') || '').trim();
      const chEl = card.querySelector('ytd-channel-name a, #channel-name a, .subhead a, a[href^="/@"], a[href*="/channel/"]');
      const channelName = (chEl?.textContent || '').trim();
      const channelUrl = chEl?.getAttribute('href') ? new URL(chEl.getAttribute('href'), location.origin).href : '';
      const availability = detectAvailability(videoId, title, card.getAttribute('aria-label') || '');
      if (!videoId && availability === 'available') return null;
      const { iso, precision } = parseSectionDateIso(dateLabel);
      const eventKey = makeEventKey(videoId, dateLabel, sIdx, iIdx, title);
      return {
        eventKey,
        videoId: videoId ? `yt_${videoId}` : '',
        sourceId: videoId,
        title: title || (availability === 'deleted' ? '[Deleted video]' : availability === 'private' ? '[Private video]' : '[Unavailable video]'),
        videoUrl: fullUrl || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ''),
        channelName,
        channelUrl,
        watchedAt: iso,
        dateLabel,
        availability,
        timestampPrecision: precision,
      };
    };

    if (sections.length > 0) {
      sections.forEach((sec, sIdx) => {
        const headingEl = sec.querySelector('#title, ytd-item-section-header-renderer #title, .item-section-header, h2');
        const dateLabel = (headingEl?.textContent || '').trim();
        const cards = sec.querySelectorAll('ytd-video-renderer, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-reel-item-renderer');
        cards.forEach((card, iIdx) => {
          const ev = extractFromCard(card, dateLabel, sIdx, iIdx);
          if (ev) events.push(ev);
        });
      });
    } else {
      const cards = document.querySelectorAll('ytd-video-renderer, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-reel-item-renderer');
      cards.forEach((card, iIdx) => {
        const ev = extractFromCard(card, '', 0, iIdx);
        if (ev) events.push(ev);
      });
    }
    return events;
  }

  function detectSignedOutYouTube() {
    const bodyText = (document.body?.innerText || '').toLowerCase();
    const hasSignInCta = Boolean(
      document.querySelector('a[href*="accounts.google.com/ServiceLogin"], ytd-button-renderer a[href*="ServiceLogin"], ytm-button-renderer a[href*="ServiceLogin"]')
    );
    const hasSignedOutHistoryMsg =
      bodyText.includes('keep track of what you watch') ||
      bodyText.includes("watch history isn't viewable when signed out") ||
      bodyText.includes('sign in to see your watch history');
    const hasHistoryCards = Boolean(
      document.querySelector('ytd-video-renderer, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-reel-item-renderer')
    );
    return !hasHistoryCards && (hasSignedOutHistoryMsg || hasSignInCta);
  }

  function detectHistorySurface() {
    const host = location.hostname.toLowerCase();
    const path = location.pathname.toLowerCase();
    const isHistoryPath = /^\/feed\/history(?:\/|$)/.test(path);
    if (!isHistoryPath) return null;
    if (host === 'm.youtube.com') return 'mobile';
    if (host === 'www.youtube.com' || host === 'youtube.com') return 'desktop';
    return null;
  }

  async function saveState(state) {
    await chrome.storage.local.set({ [STATE_KEY]: state });
    chrome.runtime.sendMessage({ type: 'RECOVERY_PROGRESS', state }).catch(() => {});
  }

  async function loadState() {
    const res = await chrome.storage.local.get(STATE_KEY);
    return res[STATE_KEY] || null;
  }

  function computeStats(entries) {
    const seenVideos = new Set();
    let unavailable = 0;
    let deleted = 0;
    let privateCount = 0;
    for (const e of entries) {
      if (e.videoId) seenVideos.add(e.videoId);
      if (e.availability === 'deleted') deleted++;
      else if (e.availability === 'private') privateCount++;
      else if (e.availability === 'unavailable') unavailable++;
    }
    return {
      totalEvents: entries.length,
      uniqueVideos: seenVideos.size,
      repeatedViews: Math.max(0, entries.length - seenVideos.size),
      unavailable,
      deleted,
      privateCount,
    };
  }

  async function runRecoveryLoop(opts = {}) {
    if (running) return;
    running = true;
    paused = false;
    stopRequested = false;

    const maxIdleScrolls = Math.max(3, Math.min(20, opts.maxIdleScrolls || 6));
    const maxItems = Math.max(100, opts.maxItems || 250000);
    const scrollDelayMs = Math.max(800, opts.scrollDelayMs || 1600);

    const surface = detectHistorySurface();
    if (!surface) {
      running = false;
      await saveState({
        status: 'error',
        error: 'Open https://www.youtube.com/feed/history or https://m.youtube.com/feed/history first.',
        updatedAt: new Date().toISOString(),
        entries: [],
        stats: computeStats([]),
      });
      return;
    }

    if (detectSignedOutYouTube()) {
      running = false;
      await saveState({
        status: 'error',
        surface,
        error: 'You appear to be signed out of YouTube. Sign in to your Google/YouTube account on this tab and click Start / Resume again.',
        updatedAt: new Date().toISOString(),
        entries: [],
        stats: computeStats([]),
      });
      return;
    }

    let state = (await loadState()) || {};
    const entryMap = new Map();
    if (Array.isArray(state.entries)) {
      for (const e of state.entries) {
        if (e && e.eventKey) entryMap.set(e.eventKey, e);
      }
    }

    state = {
      ...state,
      runId: state.runId || `ext_${Date.now().toString(36)}`,
      status: 'scanning',
      surface,
      pageUrl: location.href,
      startedAt: state.startedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      idleScrolls: 0,
      scrollCount: state.scrollCount || 0,
      lastScrollY: window.scrollY,
      error: null,
    };
    if (state.resumeScrollY && window.scrollY < state.resumeScrollY) {
      window.scrollTo({ top: state.resumeScrollY, behavior: 'auto' });
    }
    await saveState({ ...state, stats: computeStats(Array.from(entryMap.values())), entries: Array.from(entryMap.values()) });

    let idleCount = 0;
    let lastCount = entryMap.size;
    let lastHeight = document.documentElement.scrollHeight;

    while (!stopRequested && !paused && entryMap.size < maxItems) {
      const scanned = scanHistoryDom();
      for (const ev of scanned) {
        if (!entryMap.has(ev.eventKey)) {
          entryMap.set(ev.eventKey, ev);
        }
      }
      const allEntries = Array.from(entryMap.values());
      const curHeight = document.documentElement.scrollHeight;
      if (entryMap.size > lastCount || curHeight > lastHeight) {
        idleCount = 0;
        lastCount = entryMap.size;
        lastHeight = curHeight;
      } else {
        idleCount++;
      }

      state = {
        ...state,
        updatedAt: new Date().toISOString(),
        scrollCount: (state.scrollCount || 0) + 1,
        idleScrolls: idleCount,
        resumeScrollY: window.scrollY,
        stats: computeStats(allEntries),
        entries: allEntries,
      };
      await saveState(state);

      if (idleCount >= maxIdleScrolls) {
        break;
      }
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      await new Promise((resolve) => setTimeout(resolve, scrollDelayMs));
    }

    const finalEntries = Array.from(entryMap.values());
    state = {
      ...state,
      status: paused ? 'paused' : stopRequested ? 'stopped' : 'completed',
      updatedAt: new Date().toISOString(),
      resumeScrollY: window.scrollY,
      stats: computeStats(finalEntries),
      entries: finalEntries,
    };
    await saveState(state);
    running = false;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'RECOVERY_START') {
      const surface = detectHistorySurface();
      if (!surface) {
        sendResponse({
          ok: false,
          error: 'Open https://www.youtube.com/feed/history or https://m.youtube.com/feed/history first.',
        });
        return;
      }
      if (detectSignedOutYouTube()) {
        sendResponse({
          ok: false,
          error: 'You appear to be signed out of YouTube. Sign in on this tab and try Start / Resume again.',
        });
        return;
      }
      void runRecoveryLoop(msg.opts || {});
      sendResponse({ ok: true, surface });
    } else if (msg.type === 'RECOVERY_PAUSE') {
      paused = true;
      sendResponse({ ok: true });
    } else if (msg.type === 'RECOVERY_STOP') {
      stopRequested = true;
      sendResponse({ ok: true });
    } else if (msg.type === 'RECOVERY_SCAN_ONCE') {
      const scanned = scanHistoryDom();
      sendResponse({ ok: true, count: scanned.length, stats: computeStats(scanned) });
    }
  });
})();
