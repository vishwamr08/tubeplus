/* TubePlus Watch History Recovery - Content Script (Manifest V3)
 * Runs ONLY after the user clicks Start / Resume on their open YouTube History tab.
 * Reads ONLY visible DOM elements. Does NOT access session cookies or passwords.
 */
(() => {
  const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
  if (window.__tubeplusRecoveryLoaded) return;
  window.__tubeplusRecoveryLoaded = true;

  let running = false;
  let paused = false;
  let stopRequested = false;

  const MONTH_MAP = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };

  const WEEKDAY_MAP = {
    sunday: 0, sun: 0,
    monday: 1, mon: 1,
    tuesday: 2, tue: 2, tues: 2,
    wednesday: 3, wed: 3,
    thursday: 4, thu: 4, thur: 4, thurs: 4,
    friday: 5, fri: 5,
    saturday: 6, sat: 6,
  };

  const YOUTUBE_LAUNCH_MS = Date.UTC(2005, 0, 1);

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

  function extractChannelId(rawUrl) {
    if (!rawUrl) return '';
    try {
      const u = new URL(rawUrl, location.origin);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'channel' && parts[1]?.startsWith('UC')) {
        return `yt_${parts[1]}`;
      }
    } catch {
      // ignore
    }
    return '';
  }

  function parseDurationTextToSeconds(text) {
    if (!text) return 0;
    const cleaned = text.trim();
    if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(cleaned)) return 0;
    const parts = cleaned.split(':').map(Number);
    if (parts.some((p) => !Number.isFinite(p))) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return parts[0] * 60 + parts[1];
  }

  function detectAvailability(videoId, title, extraText) {
    const combined = `${title || ''} ${extraText || ''}`.toLowerCase();
    if (combined.includes('[deleted video]') || combined.includes('deleted video')) return 'deleted';
    if (combined.includes('[private video]') || combined.includes('private video')) return 'private';
    if (combined.includes('video unavailable') || combined.includes('no longer available') || !videoId) return 'unavailable';
    return 'available';
  }

  function buildValidatedDate(year, monthIdx, day) {
    if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
    const d = new Date(year, monthIdx, day, 0, 0, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== monthIdx || d.getDate() !== day) return null;
    return d;
  }

  /**
   * Year-safe YouTube date heading parser.
   * NEVER calls V8 Date.parse() on yearless labels like "Nov 10" or "Dec 11"
   * (which V8 erroneously turns into 2001-11-10 / 2001-12-11!).
   */
  function parseSectionDateIso(label) {
    const raw = (label || '').replace(/\u202f/g, ' ').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw) return { iso: '', precision: 'unknown' };
    const lower = raw.toLowerCase();
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const refMs = now.getTime();

    if (lower === 'today') {
      return { iso: startToday.toISOString(), precision: 'date' };
    }
    if (lower === 'yesterday') {
      return { iso: new Date(startToday.getTime() - 86400000).toISOString(), precision: 'date' };
    }
    if (lower in WEEKDAY_MAP) {
      const target = WEEKDAY_MAP[lower];
      let diff = (startToday.getDay() - target + 7) % 7;
      if (diff === 0) diff = 7;
      return { iso: new Date(startToday.getTime() - diff * 86400000).toISOString(), precision: 'date' };
    }
    if (/^(earlier this week|this week|last week|earlier this month|this month|last month|earlier this year|this year|older)$/i.test(raw)) {
      return { iso: '', precision: 'section' };
    }

    // Full date with explicit 4-digit year
    const hasYear = /\b(19|20)\d{2}\b/.test(raw);
    if (hasYear) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed) && parsed >= YOUTUBE_LAUNCH_MS && parsed <= refMs + 2 * 86400000) {
        const hasTime = /\d{1,2}:\d{2}(?::\d{2})?/.test(raw);
        return { iso: new Date(parsed).toISOString(), precision: hasTime ? 'exact' : 'date' };
      }
      return { iso: '', precision: 'section' };
    }

    // Month + Day without year (e.g. "Nov 10", "Dec 11")
    const monDay = /^([A-Za-z]+)\.?\s+(\d{1,2})$/.exec(raw);
    if (monDay && monDay[1].toLowerCase() in MONTH_MAP) {
      const mIdx = MONTH_MAP[monDay[1].toLowerCase()];
      const day = Number(monDay[2]);
      let year = now.getFullYear();
      let d = buildValidatedDate(year, mIdx, day);
      if (d && d.getTime() > startToday.getTime() + 86400000) {
        year -= 1;
        d = buildValidatedDate(year, mIdx, day);
      }
      if (d && d.getTime() >= YOUTUBE_LAUNCH_MS) {
        return { iso: d.toISOString(), precision: 'date' };
      }
    }

    // Day + Month without year (e.g. "10 Nov", "11 Dec")
    const dayMon = /^(\d{1,2})\s+([A-Za-z]+)\.?$/.exec(raw);
    if (dayMon && dayMon[2].toLowerCase() in MONTH_MAP) {
      const mIdx = MONTH_MAP[dayMon[2].toLowerCase()];
      const day = Number(dayMon[1]);
      let year = now.getFullYear();
      let d = buildValidatedDate(year, mIdx, day);
      if (d && d.getTime() > startToday.getTime() + 86400000) {
        year -= 1;
        d = buildValidatedDate(year, mIdx, day);
      }
      if (d && d.getTime() >= YOUTUBE_LAUNCH_MS) {
        return { iso: d.toISOString(), precision: 'date' };
      }
    }

    return { iso: '', precision: 'section' };
  }

  function makeEventKey(videoId, dateLabel, sectionIdx, itemIdx, title) {
    return `${dateLabel || 'unknown'}::s${sectionIdx}::i${itemIdx}::${videoId || title || 'empty'}`;
  }

  function scanHistoryDom() {
    const events = [];
    let globalPosition = 0;
    const sections = document.querySelectorAll('ytd-item-section-renderer, ytm-item-section-renderer');

    const extractFromCard = (card, dateLabel, sIdx, iIdx) => {
      const linkEl = card.querySelector(
        'a#video-title, a#thumbnail, a.media-item-thumbnail-container, a[href*="/watch?v="], a[href*="/shorts/"]',
      );
      const href = linkEl ? linkEl.getAttribute('href') || '' : '';
      const fullUrl = href ? new URL(href, location.origin).href : '';
      const videoId = extractVideoId(fullUrl);
      const titleEl = card.querySelector('#video-title, h3, h4, .media-item-headline');
      const title = (titleEl?.textContent || linkEl?.getAttribute('title') || '').trim();
      const chEl = card.querySelector('ytd-channel-name a, #channel-name a, .subhead a, a[href^="/@"], a[href*="/channel/"]');
      const channelName = (chEl?.textContent || '').trim();
      const channelUrl = chEl?.getAttribute('href') ? new URL(chEl.getAttribute('href'), location.origin).href : '';
      const channelId = extractChannelId(channelUrl);

      const thumbImg = card.querySelector('ytd-thumbnail img, a#thumbnail img, img.yt-core-image');
      const rawThumb = thumbImg?.getAttribute('src') || thumbImg?.getAttribute('data-thumb') || '';
      const availability = detectAvailability(videoId, title, card.getAttribute('aria-label') || '');
      if (!videoId && availability === 'available') return null;

      const thumbnailUrl =
        rawThumb && /^https?:/i.test(rawThumb)
          ? rawThumb
          : videoId && availability === 'available'
          ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
          : '';

      const avatarImg = card.querySelector('#channel-thumbnail img, ytd-channel-thumbnail-with-link-renderer img, .channel-thumbnail-icon img');
      const rawAvatar = avatarImg?.getAttribute('src') || '';
      const channelAvatar = rawAvatar && /^https?:/i.test(rawAvatar) ? rawAvatar : '';

      const durEl = card.querySelector('ytd-thumbnail-overlay-time-status-renderer #text, span.badge-shape-wiz__text, ytm-thumbnail-overlay-time-status-renderer span, .thumbnail-overlay-time-status-renderer');
      const durationTextCandidate = (durEl?.textContent || '').trim();
      const durationSeconds = parseDurationTextToSeconds(durationTextCandidate);
      const durationText = durationSeconds > 0 ? durationTextCandidate : '';

      const { iso, precision } = parseSectionDateIso(dateLabel);
      const eventKey = makeEventKey(videoId, dateLabel, sIdx, iIdx, title);
      const isShort = fullUrl.includes('/shorts/') || card.tagName.toLowerCase().includes('reel');

      return {
        eventKey,
        videoId: videoId ? `yt_${videoId}` : '',
        sourceId: videoId,
        title:
          title ||
          (availability === 'deleted'
            ? '[Deleted video]'
            : availability === 'private'
            ? '[Private video]'
            : '[Unavailable video]'),
        videoUrl: fullUrl || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ''),
        thumbnailUrl,
        channelName,
        channelId,
        channelUrl,
        channelAvatar,
        durationText,
        durationSeconds,
        watchedAt: iso,
        dateLabel,
        availability,
        timestampPrecision: precision,
        positionIndex: globalPosition++,
        isShort,
      };
    };

    if (sections.length > 0) {
      sections.forEach((sec, sIdx) => {
        const headingEl = sec.querySelector(
          '#title, ytd-item-section-header-renderer #title, .item-section-header, h2',
        );
        const dateLabel = (headingEl?.textContent || '').trim();
        const cards = sec.querySelectorAll(
          'ytd-video-renderer, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-reel-item-renderer',
        );
        cards.forEach((card, iIdx) => {
          const ev = extractFromCard(card, dateLabel, sIdx, iIdx);
          if (ev) events.push(ev);
        });
      });
    } else {
      const cards = document.querySelectorAll(
        'ytd-video-renderer, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-reel-item-renderer',
      );
      cards.forEach((card, iIdx) => {
        const ev = extractFromCard(card, '', 0, iIdx);
        if (ev) events.push(ev);
      });
    }
    return events;
  }

  function hasActiveSpinner() {
    return Boolean(
      document.querySelector(
        'tp-yt-paper-spinner[active], ytd-continuation-item-renderer tp-yt-paper-spinner-lite[active], .spinner-container.active',
      ),
    );
  }

  function hasContinuationElement() {
    return Boolean(
      document.querySelector('ytd-continuation-item-renderer, ytm-continuation-item-renderer'),
    );
  }

  function detectSignedOutYouTube() {
    const bodyText = (document.body?.innerText || '').toLowerCase();
    const hasSignInCta = Boolean(
      document.querySelector(
        'a[href*="accounts.google.com/ServiceLogin"], ytd-button-renderer a[href*="ServiceLogin"], ytm-button-renderer a[href*="ServiceLogin"]',
      ),
    );
    const hasSignedOutHistoryMsg =
      bodyText.includes('keep track of what you watch') ||
      bodyText.includes("watch history isn't viewable when signed out") ||
      bodyText.includes('sign in to see your watch history');
    const hasHistoryCards = Boolean(
      document.querySelector(
        'ytd-video-renderer, ytd-reel-item-renderer, ytm-video-with-context-renderer, ytm-reel-item-renderer',
      ),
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

  function detectAccountKey() {
    try {
      const avatarBtn = document.querySelector('#avatar-btn, ytm-topbar-menu-button-renderer img, button#avatar-btn img');
      const rawAlt = (avatarBtn?.getAttribute('alt') || avatarBtn?.getAttribute('aria-label') || '').trim();
      const chLink = document.querySelector('ytd-active-account-header-renderer #channel-handle');
      const handle = (chLink?.textContent || '').trim();
      const seed = handle || rawAlt;
      if (!seed) return '';
      let h = 0x811c9dc5;
      for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return `acct_${(h >>> 0).toString(16)}`;
    } catch {
      return '';
    }
  }

  function isSignedInYouTubePage() {
    if (document.querySelector('#avatar-btn, ytd-topbar-menu-button-renderer #avatar-btn, ytm-profile-icon')) {
      return true;
    }
    if (detectSignedOutYouTube()) {
      return false;
    }
    return Boolean(document.querySelector('ytd-video-renderer, ytd-watch-flexy, ytm-watch'));
  }

  let lastReportedWatchKey = '';
  let lastReportedAccountKey = '';
  let lastReportedSignedIn = null;
  let historyObserver = null;
  let historyScanTimer = null;
  let watchRetryTimer = null;
  const BACKFILL_PAUSE_KEY = 'tubeplus_yt_backfill_paused_v1';

  async function isBackfillManuallyPaused() {
    try {
      const r = await chrome.storage.local.get(BACKFILL_PAUSE_KEY);
      return Boolean(r[BACKFILL_PAUSE_KEY]);
    } catch {
      return false;
    }
  }

  function reportAccountStateIfChanged() {
    const signedIn = isSignedInYouTubePage();
    const accountKey = signedIn ? detectAccountKey() : '';
    if (signedIn !== lastReportedSignedIn || accountKey !== lastReportedAccountKey) {
      lastReportedSignedIn = signedIn;
      lastReportedAccountKey = accountKey;
      chrome.runtime.sendMessage({ type: 'YT_ACCOUNT_STATUS', signedIn, accountKey }).catch(() => {});
    }
    return { signedIn, accountKey };
  }

  function captureActiveWatchPageEvent() {
    const path = location.pathname.toLowerCase();
    const isWatchRoute = path === '/watch' || path.startsWith('/shorts/') || path.startsWith('/live/');
    if (!isWatchRoute) return;
    const videoId = extractVideoId(location.href);
    if (!videoId) return;

    const { signedIn, accountKey } = reportAccountStateIfChanged();
    if (!signedIn) return;

    const bucket = Math.floor(Date.now() / 60000); // Deduplicate same-minute DOM re-fires, keep repeated watches across time
    const watchKey = `${accountKey}|${videoId}|${bucket}`;
    if (watchKey === lastReportedWatchKey) return;

    const titleEl = document.querySelector(
      'ytd-watch-metadata h1 yt-formatted-string, h1.ytd-video-primary-info-renderer, ytm-slim-video-information-renderer h2, #reel-player-header-renderer h2',
    );
    const title = (titleEl?.textContent || document.title.replace(/\s*-\s*YouTube$/i, '')).trim();
    const chEl = document.querySelector(
      'ytd-watch-metadata ytd-channel-name a, #owner #channel-name a, ytm-slim-owner-renderer a, a[href^="/@"]',
    );
    const channelName = (chEl?.textContent || '').trim();
    const channelUrl = chEl?.getAttribute('href') ? new URL(chEl.getAttribute('href'), location.origin).href : '';
    const channelId = extractChannelId(channelUrl);
    const avatarEl = document.querySelector('#owner #avatar img, ytd-video-owner-renderer img, ytm-slim-owner-renderer img');
    const channelAvatar = avatarEl?.getAttribute('src') || '';
    const videoEl = document.querySelector('video');
    const durationSeconds = videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? Math.floor(videoEl.duration) : 0;

    const nowIso = new Date().toISOString();
    const ev = {
      eventKey: `watch::${accountKey || 'default'}::${videoId}::${nowIso.slice(0, 16)}`,
      videoId: `yt_${videoId}`,
      sourceId: videoId,
      title: title || `YouTube video (${videoId})`,
      videoUrl: location.href,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
      channelName,
      channelId,
      channelUrl,
      channelAvatar: /^https?:/i.test(channelAvatar) ? channelAvatar : '',
      durationSeconds,
      durationText: '',
      watchedAt: nowIso,
      dateLabel: 'Today',
      timestampPrecision: 'exact',
      availability: detectAvailability(videoId, title, ''),
      capturedAtMs: Date.now(),
      isShort: path.startsWith('/shorts/'),
      accountKey,
    };

    lastReportedWatchKey = watchKey;
    chrome.runtime
      .sendMessage({
        type: 'YT_AUTO_EVENTS',
        surface: location.hostname.toLowerCase() === 'm.youtube.com' ? 'mobile' : 'desktop',
        accountKey,
        signedIn: true,
        entries: [ev],
      })
      .catch(() => {});

    // Re-capture once after 2.5s if SPA metadata (channel/duration) had not hydrated yet
    if ((!ev.channelName || !ev.durationSeconds) && !watchRetryTimer) {
      watchRetryTimer = setTimeout(() => {
        watchRetryTimer = null;
        if (extractVideoId(location.href) === videoId) {
          lastReportedWatchKey = '';
          captureActiveWatchPageEvent();
        }
      }, 2500);
    }
  }

  function pushVisibleHistorySnapshot() {
    const surface = detectHistorySurface();
    if (!surface) return;
    const { signedIn, accountKey } = reportAccountStateIfChanged();
    if (!signedIn) return;
    const entries = scanHistoryDom().map((e) => ({ ...e, accountKey, capturedAtMs: Date.now() }));
    if (entries.length > 0) {
      chrome.runtime
        .sendMessage({
          type: 'YT_AUTO_EVENTS',
          surface,
          accountKey,
          signedIn: true,
          backfillStatus: running ? 'scanning' : 'watching',
          entries,
        })
        .catch(() => {});
    }
  }

  function attachHistoryObserverIfNeeded() {
    if (!detectHistorySurface() || historyObserver) return;
    historyObserver = new MutationObserver(() => {
      if (historyScanTimer) clearTimeout(historyScanTimer);
      historyScanTimer = setTimeout(() => {
        pushVisibleHistorySnapshot();
      }, 350);
    });
    if (document.body) {
      historyObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  function handleNavigationChange() {
    setTimeout(async () => {
      reportAccountStateIfChanged();
      if (detectHistorySurface()) {
        attachHistoryObserverIfNeeded();
        pushVisibleHistorySnapshot();
        const manuallyPaused = await isBackfillManuallyPaused();
        if (!running && !paused && !manuallyPaused && isSignedInYouTubePage()) {
          void runRecoveryLoop({ maxIdleScrolls: 8, scrollDelayMs: 1600 });
        }
      } else {
        captureActiveWatchPageEvent();
      }
    }, 600);
  }

  window.addEventListener('yt-navigate-finish', handleNavigationChange);
  window.addEventListener('popstate', handleNavigationChange);
  // Automatic initial initialization (no manual popup click required!)
  handleNavigationChange();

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

    const maxIdleScrolls = Math.max(5, Math.min(25, opts.maxIdleScrolls || 10));
    const maxItems = Math.max(100, opts.maxItems || 250000);
    const baseDelayMs = Math.max(900, opts.scrollDelayMs || 1600);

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
    await saveState({
      ...state,
      stats: computeStats(Array.from(entryMap.values())),
      entries: Array.from(entryMap.values()),
    });

    let idleCount = 0;
    let lastCount = entryMap.size;
    let lastHeight = document.documentElement.scrollHeight;

    while (!stopRequested && !paused && entryMap.size < maxItems) {
      const scanned = scanHistoryDom().map((e) => ({ ...e, accountKey: detectAccountKey(), capturedAtMs: Date.now() }));
      let newlyAddedBatch = [];
      for (const ev of scanned) {
        if (!entryMap.has(ev.eventKey)) {
          entryMap.set(ev.eventKey, ev);
          newlyAddedBatch.push(ev);
        }
      }
      if (newlyAddedBatch.length > 0) {
        chrome.runtime
          .sendMessage({
            type: 'YT_AUTO_EVENTS',
            runId: state.runId,
            surface,
            accountKey: detectAccountKey(),
            signedIn: true,
            backfillStatus: 'scanning',
            entries: newlyAddedBatch,
          })
          .catch(() => {});
      }
      const allEntries = Array.from(entryMap.values());
      const curHeight = document.documentElement.scrollHeight;
      const loadingNow = hasActiveSpinner();

      if (entryMap.size > lastCount || curHeight > lastHeight) {
        idleCount = 0;
        lastCount = entryMap.size;
        lastHeight = curHeight;
      } else if (!loadingNow) {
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

      if (idleCount >= maxIdleScrolls && !loadingNow && !hasContinuationElement()) {
        break;
      }
      if (idleCount >= maxIdleScrolls + 4) {
        break;
      }
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      const waitMs = Math.min(4500, baseDelayMs + idleCount * 250);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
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
      void chrome.storage.local.set({ [BACKFILL_PAUSE_KEY]: false });
      void runRecoveryLoop(msg.opts || {});
      sendResponse({ ok: true, surface });
    } else if (msg.type === 'RECOVERY_PAUSE') {
      paused = true;
      void chrome.storage.local.set({ [BACKFILL_PAUSE_KEY]: true });
      sendResponse({ ok: true });
    } else if (msg.type === 'RECOVERY_STOP') {
      stopRequested = true;
      void chrome.storage.local.set({ [BACKFILL_PAUSE_KEY]: true });
      sendResponse({ ok: true });
    } else if (msg.type === 'RECOVERY_SCAN_ONCE') {
      const scanned = scanHistoryDom();
      sendResponse({ ok: true, count: scanned.length, stats: computeStats(scanned) });
    }
  });
})();
