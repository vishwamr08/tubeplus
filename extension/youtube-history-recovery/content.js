/* TubePlus Automatic YouTube History Recovery & Sync — Content Script (MV3 v2.1.0)
 *
 * Reads ONLY visible DOM elements on authorized YouTube pages.
 * NEVER reads session cookies, tokens, passwords, or inaccessible endpoints.
 *
 * Capabilities:
 *  - Accurate signed-in / signed-out detection across desktop & mobile YouTube.
 *  - Non-PII account fingerprinting (avoids generic "Account menu" collisions).
 *  - Detects paused history, empty history, rate limits, CAPTCHAs & retryable errors.
 *  - Resilient automated scrolling & pagination (instant scroll + container scroll +
 *    continuation button clicks + Retry backoff + background-tab safe).
 *  - Stable occurrence-based event keys (eliminates s0::i0 shift duplicates while
 *    preserving genuine repeated watches!).
 *  - Checkpoint-aware resumption & incremental catch-up mode.
 *  - Safe abort on account switch or sign-out.
 *  - Real-time live capture of newly watched videos (minute-stable retries).
 *  - Delta-only messaging to background worker (zero storage bloat).
 */
(() => {
  const COORDINATOR_KEY = 'tubeplus_yt_recovery_coordinator_v1';
  const BACKFILL_PAUSE_KEY = 'tubeplus_yt_backfill_paused_v1';
  const YOUTUBE_LAUNCH_MS = Date.UTC(2005, 0, 1);

  if (window.__tubeplusRecoveryLoaded) return;
  window.__tubeplusRecoveryLoaded = true;

  let running = false;
  let paused = false;
  let stopRequested = false;
  let switchAborted = false;
  let activeRunAccountKey = '';
  let activeRunId = '';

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

  function stableHashHex(input) {
    let h1 = 0x811c9dc5;
    let h2 = 0x811c9dc5 ^ 0x9e3779b9;
    const str = String(input || '');
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 ^= ch;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= ch + i;
      h2 = Math.imul(h2, 0x01000193);
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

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
    if (
      combined.includes('video unavailable') ||
      combined.includes('no longer available') ||
      combined.includes('this video has been removed') ||
      !videoId
    ) {
      return 'unavailable';
    }
    return 'available';
  }

  function buildValidatedDate(year, monthIdx, day) {
    if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
    const d = new Date(year, monthIdx, day, 0, 0, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== monthIdx || d.getDate() !== day) return null;
    return d;
  }

  function toLocalYmd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Year-safe YouTube date heading parser (avoids V8 year-2001 bug on "Nov 10").
   */
  function parseSectionDateIso(label) {
    const raw = (label || '').replace(/\u202f/g, ' ').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw) return { iso: '', ymd: '', precision: 'unknown' };
    const lower = raw.toLowerCase();
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const refMs = now.getTime();

    if (lower === 'today') {
      return { iso: startToday.toISOString(), ymd: toLocalYmd(startToday), precision: 'date' };
    }
    if (lower === 'yesterday') {
      const y = new Date(startToday.getTime() - 86400000);
      return { iso: y.toISOString(), ymd: toLocalYmd(y), precision: 'date' };
    }
    if (lower in WEEKDAY_MAP) {
      const target = WEEKDAY_MAP[lower];
      let diff = (startToday.getDay() - target + 7) % 7;
      if (diff === 0) diff = 7;
      const d = new Date(startToday.getTime() - diff * 86400000);
      return { iso: d.toISOString(), ymd: toLocalYmd(d), precision: 'date' };
    }
    if (/^(earlier this week|this week|last week|earlier this month|this month|last month|earlier this year|this year|older)$/i.test(raw)) {
      return { iso: '', ymd: lower.replace(/\s+/g, '_'), precision: 'section' };
    }

    const hasYear = /\b(19|20)\d{2}\b/.test(raw);
    if (hasYear) {
      const parsed = Date.parse(raw);
      if (Number.isFinite(parsed) && parsed >= YOUTUBE_LAUNCH_MS && parsed <= refMs + 2 * 86400000) {
        const dt = new Date(parsed);
        const hasTime = /\d{1,2}:\d{2}(?::\d{2})?/.test(raw);
        return { iso: dt.toISOString(), ymd: toLocalYmd(dt), precision: hasTime ? 'exact' : 'date' };
      }
      return { iso: '', ymd: lower.replace(/[^a-z0-9]+/g, '_'), precision: 'section' };
    }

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
        return { iso: d.toISOString(), ymd: toLocalYmd(d), precision: 'date' };
      }
    }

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
        return { iso: d.toISOString(), ymd: toLocalYmd(d), precision: 'date' };
      }
    }

    return { iso: '', ymd: lower.replace(/[^a-z0-9]+/g, '_'), precision: 'section' };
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

  function getHistoryCardNodes(root) {
    return Array.from(
      root.querySelectorAll(
        [
          'ytd-video-renderer',
          'ytd-reel-item-renderer',
          'ytm-video-with-context-renderer',
          'ytm-reel-item-renderer',
          'ytm-shorts-lockup-view-model',
          'ytm-shorts-lockup-view-model-v2',
          'yt-lockup-view-model',
        ].join(','),
      ),
    ).filter((el) => {
      // Avoid double-matching nested lockups inside a ytd-video-renderer
      const parent = el.parentElement;
      if (!parent) return true;
      return !parent.closest('ytd-video-renderer, ytm-video-with-context-renderer');
    });
  }

  function extractFromCard(card, dateLabel, parsedDate, globalPosition) {
    const linkEl = card.querySelector(
      [
        'a#video-title',
        'a#thumbnail',
        'a.media-item-thumbnail-container',
        'a.shortsLockupViewModelHostEndpoint',
        'a.yt-lockup-metadata-view-model__title',
        'a.yt-lockup-view-model__content-image',
        'a[href*="/watch?v="]',
        'a[href*="/shorts/"]',
        'a[href*="/live/"]',
      ].join(','),
    );
    const href = linkEl ? linkEl.getAttribute('href') || '' : '';
    const fullUrl = href ? new URL(href, location.origin).href : '';
    const videoId = extractVideoId(fullUrl);
    const titleEl = card.querySelector(
      '#video-title, h3, h4, .media-item-headline, .shortsLockupViewModelHostMetadataTitle, .yt-lockup-metadata-view-model__title span',
    );
    const title = (
      titleEl?.textContent ||
      linkEl?.getAttribute('title') ||
      linkEl?.getAttribute('aria-label') ||
      ''
    ).trim();

    const chEl = card.querySelector(
      [
        'ytd-channel-name a',
        '#channel-name a',
        '.subhead a',
        'yt-content-metadata-view-model a[href^="/@"]',
        'yt-content-metadata-view-model a[href*="/channel/"]',
        'a[href^="/@"]',
        'a[href*="/channel/"]',
      ].join(','),
    );
    const channelName = (chEl?.textContent || '').trim();
    const chHref = chEl?.getAttribute('href') || '';
    const channelUrl = chHref ? new URL(chHref, location.origin).href : '';
    const channelId = extractChannelId(channelUrl);

    const thumbImg = card.querySelector('ytd-thumbnail img, a#thumbnail img, img.yt-core-image, img');
    const rawThumb =
      thumbImg?.getAttribute('src') ||
      thumbImg?.getAttribute('data-thumb') ||
      thumbImg?.getAttribute('data-src') ||
      '';
    const availability = detectAvailability(videoId, title, card.getAttribute('aria-label') || '');
    if (!videoId && availability === 'available') return null;

    const thumbnailUrl =
      rawThumb && /^https?:/i.test(rawThumb)
        ? rawThumb
        : videoId && availability === 'available'
        ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
        : '';

    const avatarImg = card.querySelector(
      '#channel-thumbnail img, ytd-channel-thumbnail-with-link-renderer img, .channel-thumbnail-icon img, yt-decorated-avatar-view-model img',
    );
    const rawAvatar = avatarImg?.getAttribute('src') || avatarImg?.getAttribute('data-src') || '';
    const channelAvatar = rawAvatar && /^https?:/i.test(rawAvatar) ? rawAvatar : '';

    const durEl = card.querySelector(
      [
        'ytd-thumbnail-overlay-time-status-renderer #text',
        'span.badge-shape-wiz__text',
        'ytm-thumbnail-overlay-time-status-renderer span',
        '.thumbnail-overlay-time-status-renderer',
        '.yt-badge-shape__text',
      ].join(','),
    );
    const durationTextCandidate = (durEl?.textContent || '').trim();
    const durationSeconds = parseDurationTextToSeconds(durationTextCandidate);
    const durationText = durationSeconds > 0 ? durationTextCandidate : '';

    const isShort =
      fullUrl.includes('/shorts/') ||
      card.tagName.toLowerCase().includes('reel') ||
      card.tagName.toLowerCase().includes('shorts-lockup');

    return {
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
      watchedAt: parsedDate.iso,
      dateLabel,
      dateBucket: parsedDate.ymd || 'unknown',
      availability,
      timestampPrecision: parsedDate.precision,
      positionIndex: globalPosition,
      isShort,
    };
  }

  /**
   * Scans visible YouTube History DOM and assigns STABLE occurrence-based keys
   * (immune to shifting s0::i0 indices when new videos are watched or dates roll over!).
   */
  function scanHistoryDom(accountKey = '') {
    const rawItems = [];
    let globalPosition = 0;
    const sections = document.querySelectorAll('ytd-item-section-renderer, ytm-item-section-renderer');

    if (sections.length > 0) {
      sections.forEach((sec) => {
        const headingEl = sec.querySelector(
          'ytd-item-section-header-renderer #title, #header #title, .item-section-header, #title, h2',
        );
        const dateLabel = (headingEl?.textContent || '').trim();
        const parsedDate = parseSectionDateIso(dateLabel);
        const cards = getHistoryCardNodes(sec);
        cards.forEach((card) => {
          const ev = extractFromCard(card, dateLabel, parsedDate, globalPosition++);
          if (ev) rawItems.push(ev);
        });
      });
    } else {
      const parsedDate = { iso: '', ymd: 'unknown', precision: 'unknown' };
      const cards = getHistoryCardNodes(document);
      cards.forEach((card) => {
        const ev = extractFromCard(card, '', parsedDate, globalPosition++);
        if (ev) rawItems.push(ev);
      });
    }

    const todayYmd = toLocalYmd(new Date());
    const acctTag = accountKey || 'default';

    // Partition items by bucket; Today counts bottom-to-top so prepended new watches
    // NEVER re-index older Today watches. Past/coarse buckets count top-to-bottom so
    // appended lazy-loaded older items NEVER re-index previously loaded entries.
    const countsForward = new Map();
    const todayIndices = [];
    const results = new Array(rawItems.length);

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      if (item.dateBucket === todayYmd) {
        todayIndices.push(i);
        continue;
      }
      const videoToken =
        item.videoId || `missing_${stableHashHex(`${item.availability}|${item.title}`).slice(0, 10)}`;
      const bucketKey = `${item.dateBucket}::${videoToken}`;
      const occ = countsForward.get(bucketKey) || 0;
      countsForward.set(bucketKey, occ + 1);
      const { dateBucket, ...rest } = item;
      results[i] = {
        ...rest,
        eventKey: `hist::${acctTag}::${dateBucket}::${videoToken}::${occ}`,
        accountKey: accountKey || '',
      };
    }

    const countsReverse = new Map();
    for (let j = todayIndices.length - 1; j >= 0; j--) {
      const i = todayIndices[j];
      const item = rawItems[i];
      const videoToken =
        item.videoId || `missing_${stableHashHex(`${item.availability}|${item.title}`).slice(0, 10)}`;
      const bucketKey = `${item.dateBucket}::${videoToken}`;
      const occ = countsReverse.get(bucketKey) || 0;
      countsReverse.set(bucketKey, occ + 1);
      const { dateBucket, ...rest } = item;
      results[i] = {
        ...rest,
        eventKey: `hist::${acctTag}::${dateBucket}::${videoToken}::${occ}`,
        accountKey: accountKey || '',
      };
    }

    return results.filter(Boolean);
  }

  function hasActiveSpinner() {
    return Boolean(
      document.querySelector(
        'tp-yt-paper-spinner[active], ytd-continuation-item-renderer tp-yt-paper-spinner-lite[active], .spinner-container.active, ytm-continuation-item-renderer .spinner',
      ),
    );
  }

  function getContinuationElement() {
    return document.querySelector(
      'ytd-continuation-item-renderer, ytm-continuation-item-renderer, yt-next-continuation',
    );
  }

  function hasContinuationElement() {
    return Boolean(getContinuationElement());
  }

  function getPrimaryHistoryText() {
    const scope =
      document.querySelector('ytd-browse[page-subtype="history"], ytm-browse[tab-identifier="FEhistory"], #primary, main') ||
      document.body;
    return (scope?.innerText || '').toLowerCase();
  }

  function detectSignedOutMarkers() {
    if (location.hostname.toLowerCase() === 'accounts.google.com') return true;
    const signInCta = Boolean(
      document.querySelector(
        [
          'ytd-masthead a[href*="accounts.google.com/ServiceLogin"]',
          'ytd-masthead a[href*="accounts.google.com/InteractiveLogin"]',
          'ytd-masthead a[href*="accounts.google.com/v3/signin"]',
          'ytm-header-bar a[href*="ServiceLogin"]',
          'a[href*="accounts.google.com/ServiceLogin"]',
          'a[href*="accounts.google.com/v3/signin"]',
          'ytd-button-renderer a[href*="ServiceLogin"]',
          'ytm-button-renderer a[href*="ServiceLogin"]',
        ].join(','),
      ),
    );
    const hasHistoryPath = Boolean(detectHistorySurface());
    if (hasHistoryPath) {
      const msgText = getPrimaryHistoryText();
      if (
        msgText.includes('keep track of what you watch') ||
        msgText.includes("watch history isn't viewable when signed out") ||
        msgText.includes('sign in to see your watch history')
      ) {
        return true;
      }
    }
    return signInCta;
  }

  function isSignedInYouTubePage() {
    // Explicit signed-in controls take priority
    if (
      document.querySelector(
        '#avatar-btn, ytd-topbar-menu-button-renderer #avatar-btn, button#avatar-btn, ytm-profile-icon, ytd-active-account-header-renderer',
      )
    ) {
      return true;
    }
    // Explicit sign-in CTA means signed out EVEN IF homepage video cards are visible!
    if (detectSignedOutMarkers()) {
      return false;
    }
    // On /feed/history, presence of video cards guarantees an authorized signed-in view
    if (detectHistorySurface() && getHistoryCardNodes(document).length > 0) {
      return true;
    }
    // Still hydrating — do not falsely guess signedIn=true
    return null;
  }

  function detectSignedOutYouTube() {
    return isSignedInYouTubePage() === false;
  }

  function detectHistoryPageState(cardCount) {
    if (isSignedInYouTubePage() === false) return 'signed_out';

    if (
      document.querySelector('iframe[src*="recaptcha"], form#captcha-form, #captcha-form')
    ) {
      return 'rate_limited';
    }

    const msgNodes = Array.from(
      document.querySelectorAll(
        'ytd-message-renderer, ytm-message-renderer, ytd-background-promo-renderer, .yt-empty-state',
      ),
    );
    const msgText = msgNodes.map((n) => n.textContent || '').join(' ').toLowerCase();
    const primaryText = cardCount === 0 ? getPrimaryHistoryText() : msgText;

    if (
      primaryText.includes('too many requests') ||
      primaryText.includes('unusual traffic') ||
      primaryText.includes('verify you are human')
    ) {
      return 'rate_limited';
    }

    if (
      cardCount === 0 &&
      (primaryText.includes('your watch history is off') ||
        primaryText.includes('watch history is paused') ||
        primaryText.includes('turn on watch history') ||
        msgText.includes('watch history is paused'))
    ) {
      return 'history_paused';
    }

    if (
      cardCount === 0 &&
      !hasActiveSpinner() &&
      !hasContinuationElement() &&
      (primaryText.includes('this list has no videos') ||
        primaryText.includes('your watch history is empty') ||
        primaryText.includes('no videos in your watch history'))
    ) {
      return 'empty';
    }

    return 'ok';
  }

  function findClickablePaginationOrRetry() {
    const scope = getContinuationElement() || document;
    const candidates = Array.from(
      scope.querySelectorAll('button, tp-yt-paper-button, yt-button-renderer button, a[role="button"]'),
    );
    for (const el of candidates) {
      const label = (el.textContent || el.getAttribute('aria-label') || '').trim().toLowerCase();
      if (!label) continue;
      if (
        label === 'retry' ||
        label === 'try again' ||
        label.includes('show more') ||
        label.includes('load more')
      ) {
        return { el, isRetry: label.includes('retry') || label.includes('try again') };
      }
    }
    return null;
  }

  function isGenericAccountLabel(str) {
    const l = (str || '').trim().toLowerCase();
    return (
      !l ||
      l === 'account menu' ||
      l === 'avatar image' ||
      l === 'profile' ||
      l === 'profile photo' ||
      l === 'menu' ||
      l === 'youtube' ||
      l === 'settings' ||
      l === 'sign in'
    );
  }

  function detectAccountKey() {
    try {
      const chLink = document.querySelector('ytd-active-account-header-renderer #channel-handle');
      const handle = (chLink?.textContent || '').trim();
      if (handle && !isGenericAccountLabel(handle)) {
        return `acct_${stableHashHex(handle).slice(0, 12)}`;
      }

      const avatarImg = document.querySelector(
        '#avatar-btn img, ytd-topbar-menu-button-renderer #avatar-btn img, button#avatar-btn img, ytm-profile-icon img, ytm-topbar-menu-button-renderer img',
      );
      const rawSrc = (avatarImg?.getAttribute('src') || '').trim();
      if (rawSrc && /^https?:\/\//i.test(rawSrc) && !rawSrc.includes('default_avatar') && !rawSrc.includes('silhouette')) {
        // Normalize thumbnail size parameter so desktop & mobile produce the same non-PII hash
        const normalizedSrc = rawSrc.replace(/=s\d+[^/?#]*/, '=s');
        return `acct_${stableHashHex(normalizedSrc).slice(0, 12)}`;
      }

      const avatarBtn = document.querySelector('#avatar-btn, button#avatar-btn, ytm-profile-icon');
      const alt = (avatarBtn?.getAttribute('alt') || avatarBtn?.getAttribute('aria-label') || '').trim();
      if (!isGenericAccountLabel(alt)) {
        return `acct_${stableHashHex(alt).slice(0, 12)}`;
      }
      return '';
    } catch {
      return '';
    }
  }

  function scrollToBottomInstant() {
    const docEl = document.scrollingElement || document.documentElement;
    const targetH = Math.max(
      docEl?.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0,
    );

    const cont = getContinuationElement();
    if (cont && typeof cont.scrollIntoView === 'function') {
      try {
        cont.scrollIntoView({ behavior: 'instant', block: 'end' });
      } catch {
        cont.scrollIntoView(false);
      }
    }

    try {
      window.scrollTo({ top: targetH, behavior: 'instant' });
    } catch {
      window.scrollTo(0, targetH);
    }

    // Also advance any custom YouTube scroll wrapper if present
    const ytdApp = document.querySelector('ytd-app');
    if (ytdApp && ytdApp.scrollHeight > ytdApp.clientHeight + 20) {
      ytdApp.scrollTop = ytdApp.scrollHeight;
    }

    try {
      window.dispatchEvent(new Event('scroll', { bubbles: true }));
    } catch {
      // ignore
    }
    return targetH;
  }

  let lastReportedWatchKey = '';
  let lastReportedWatchVideoId = '';
  let lastReportedWatchMinute = '';
  let lastReportedAccountKey = '';
  let lastReportedSignedIn = null;
  let historyObserver = null;
  let historyScanTimer = null;
  let watchRetryTimer = null;

  async function isAutoRecoveryAuthorizedAndActive() {
    try {
      const r = await chrome.storage.local.get([COORDINATOR_KEY, BACKFILL_PAUSE_KEY]);
      if (r[BACKFILL_PAUSE_KEY]) return false;
      const coord = r[COORDINATOR_KEY];
      return Boolean(coord && coord.authorized && !coord.userPaused);
    } catch {
      return false;
    }
  }

  function reportAccountStateIfChanged() {
    const signedIn = isSignedInYouTubePage();
    if (signedIn === null) return { signedIn: null, accountKey: '' };
    const accountKey = signedIn ? detectAccountKey() : '';
    if (signedIn !== lastReportedSignedIn || accountKey !== lastReportedAccountKey) {
      const prevAcct = lastReportedAccountKey;
      lastReportedSignedIn = signedIn;
      lastReportedAccountKey = accountKey;
      chrome.runtime.sendMessage({ type: 'YT_ACCOUNT_STATUS', signedIn, accountKey }).catch(() => {});
      if (running && prevAcct && accountKey && prevAcct !== accountKey) {
        switchAborted = true;
      }
      if (running && signedIn === false) {
        switchAborted = true;
      }
    }
    return { signedIn, accountKey };
  }

  function captureActiveWatchPageEvent(isMetadataRetry = false) {
    const path = location.pathname.toLowerCase();
    const isWatchRoute = path === '/watch' || path.startsWith('/shorts/') || path.startsWith('/live/');
    if (!isWatchRoute) return;
    const videoId = extractVideoId(location.href);
    if (!videoId) return;

    const { signedIn, accountKey } = reportAccountStateIfChanged();
    if (signedIn !== true) return;

    const nowIso = new Date().toISOString();
    // Preserve the original watch minute across metadata retries so 13:05:59 -> 13:06:01 never duplicates!
    const minuteBucket =
      isMetadataRetry && lastReportedWatchVideoId === videoId && lastReportedWatchMinute
        ? lastReportedWatchMinute
        : nowIso.slice(0, 16);

    const watchKey = `${accountKey}|${videoId}|${minuteBucket}`;
    if (!isMetadataRetry && watchKey === lastReportedWatchKey) return;

    const titleEl = document.querySelector(
      'ytd-watch-metadata h1 yt-formatted-string, h1.ytd-video-primary-info-renderer, ytm-slim-video-information-renderer h2, #reel-player-header-renderer h2',
    );
    const title = (titleEl?.textContent || document.title.replace(/\s*-\s*YouTube$/i, '')).trim();
    const chEl = document.querySelector(
      'ytd-watch-metadata ytd-channel-name a, #owner #channel-name a, ytm-slim-owner-renderer a, a[href^="/@"]',
    );
    const channelName = (chEl?.textContent || '').trim();
    const chHref = chEl?.getAttribute('href') || '';
    const channelUrl = chHref ? new URL(chHref, location.origin).href : '';
    const channelId = extractChannelId(channelUrl);
    const avatarEl = document.querySelector(
      '#owner #avatar img, ytd-video-owner-renderer img, ytm-slim-owner-renderer img',
    );
    const channelAvatar = avatarEl?.getAttribute('src') || '';
    const videoEl = document.querySelector('video');
    const durationSeconds =
      videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? Math.floor(videoEl.duration) : 0;

    const ev = {
      eventKey: `watch::${accountKey || 'default'}::${videoId}::${minuteBucket}`,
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
      watchedAt: isMetadataRetry ? `${minuteBucket}:00.000Z` : nowIso,
      dateLabel: 'Today',
      timestampPrecision: 'exact',
      availability: detectAvailability(videoId, title, ''),
      capturedAtMs: Date.now(),
      isShort: path.startsWith('/shorts/'),
      accountKey,
    };

    lastReportedWatchKey = watchKey;
    lastReportedWatchVideoId = videoId;
    lastReportedWatchMinute = minuteBucket;

    chrome.runtime
      .sendMessage({
        type: 'YT_AUTO_EVENTS',
        surface: location.hostname.toLowerCase() === 'm.youtube.com' ? 'mobile' : 'desktop',
        accountKey,
        signedIn: true,
        entries: [ev],
      })
      .catch(() => {});

    if (!isMetadataRetry && (!ev.channelName || !ev.durationSeconds) && !watchRetryTimer) {
      watchRetryTimer = setTimeout(() => {
        watchRetryTimer = null;
        if (extractVideoId(location.href) === videoId) {
          captureActiveWatchPageEvent(true);
        }
      }, 2500);
    }
  }

  function pushVisibleHistorySnapshot() {
    const surface = detectHistorySurface();
    if (!surface || running) return;
    const { signedIn, accountKey } = reportAccountStateIfChanged();
    if (signedIn !== true) return;
    const entries = scanHistoryDom(accountKey).map((e) => ({ ...e, capturedAtMs: Date.now() }));
    if (entries.length > 0) {
      chrome.runtime
        .sendMessage({
          type: 'YT_AUTO_EVENTS',
          surface,
          accountKey,
          signedIn: true,
          backfillStatus: 'watching',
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
        reportAccountStateIfChanged();
        if (!running) {
          pushVisibleHistorySnapshot();
        }
      }, 450);
    });
    if (document.body) {
      historyObserver.observe(document.body, { childList: true, subtree: true });
    }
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

  function sendCheckpoint(payload) {
    chrome.runtime.sendMessage({ type: 'YT_RECOVERY_CHECKPOINT', ...payload }).catch(() => {});
  }

  async function runRecoveryLoop(opts = {}) {
    if (running) return;
    running = true;
    paused = false;
    stopRequested = false;
    switchAborted = false;

    const surface = detectHistorySurface();
    if (!surface) {
      running = false;
      sendCheckpoint({
        status: 'error',
        coverageStatus: 'error',
        error: 'Active tab is not a YouTube History page.',
      });
      return;
    }

    // Wait briefly if YouTube SPA shell is still hydrating signed-in header
    let initialSignedIn = isSignedInYouTubePage();
    for (let w = 0; w < 6 && initialSignedIn === null; w++) {
      await new Promise((r) => setTimeout(r, 500));
      initialSignedIn = isSignedInYouTubePage();
    }

    if (initialSignedIn === false) {
      running = false;
      sendCheckpoint({
        status: 'signed_out',
        coverageStatus: 'signed_out',
        error: 'Signed out of YouTube. Sign in to resume automatic history recovery.',
      });
      return;
    }

    const mode = opts.mode === 'incremental' ? 'incremental' : 'full';
    const initialAccountKey = (opts.accountKey || detectAccountKey() || '').trim();
    activeRunAccountKey = initialAccountKey;
    activeRunId = opts.runId || `auto_${Date.now().toString(36)}`;

    const resumeCp = opts.resumeCheckpoint || {};
    const maxIdleScrolls = Math.max(4, Math.min(20, opts.maxIdleScrolls || (mode === 'incremental' ? 5 : 12)));
    const maxItems = Math.max(100, opts.maxItems || 250000);
    const baseDelayMs = Math.max(900, opts.scrollDelayMs || (mode === 'incremental' ? 1400 : 1700));
    const maxRetryClicks = 3;
    const incrementalStopStreak = 15;

    const knownKeys = new Set(Array.isArray(resumeCp.recentBoundaryKeys) ? resumeCp.recentBoundaryKeys : []);
    const discoveredKeys = new Set();
    let totalDiscovered = Math.max(0, Number(resumeCp.discoveredCount || 0));
    let scrollCount = Math.max(0, Number(resumeCp.scrollCount || 0));
    let idleCount = 0;
    let retryClicks = 0;
    let lastCount = 0;
    let lastHeight = 0;
    let lastDateLabel = resumeCp.lastDateLabel || '';
    let lastEventKey = resumeCp.lastEventKey || '';
    let oldestWatchedAt = null;
    let newestWatchedAt = null;
    let allSeenEntriesStats = {
      uniqueVideos: 0,
      repeatedViews: 0,
      deleted: 0,
      privateCount: 0,
      unavailable: 0,
    };
    const uniqueVideosSet = new Set();
    let totalDeleted = 0;
    let totalPrivate = 0;
    let totalUnavailable = 0;
    let endState = null;

    if (mode === 'full' && resumeCp.lastScrollY && window.scrollY < resumeCp.lastScrollY) {
      try {
        window.scrollTo({ top: resumeCp.lastScrollY, behavior: 'instant' });
      } catch {
        window.scrollTo(0, resumeCp.lastScrollY);
      }
    }

    sendCheckpoint({
      runId: activeRunId,
      mode,
      accountKey: activeRunAccountKey,
      status: 'running',
      coverageStatus: 'partial',
      discoveredCount: mode === 'full' ? totalDiscovered : 0,
      scrollCount,
      lastScrollY: window.scrollY || 0,
      lastDateLabel,
      lastEventKey,
      lastCheckpoint: scrollCount > 0 ? `resumed_scroll:${scrollCount}` : 'started',
    });

    while (!stopRequested && !paused && !switchAborted && discoveredKeys.size < maxItems) {
      // Safe account switch / sign-out guard every iteration
      const liveSignedIn = isSignedInYouTubePage();
      const liveAcct = liveSignedIn === true ? detectAccountKey() : '';
      if (liveSignedIn === false) {
        endState = { status: 'signed_out', coverageStatus: discoveredKeys.size > 0 ? 'partial' : 'signed_out', error: 'Signed out of YouTube during automated recovery.' };
        break;
      }
      if (liveAcct && activeRunAccountKey && liveAcct !== activeRunAccountKey) {
        endState = { status: 'interrupted', coverageStatus: 'partial', error: 'YouTube account switched; saving checkpoint for previous account.' };
        chrome.runtime.sendMessage({ type: 'YT_ACCOUNT_STATUS', signedIn: true, accountKey: liveAcct }).catch(() => {});
        break;
      }
      if (liveAcct && !activeRunAccountKey) {
        activeRunAccountKey = liveAcct;
      }

      const scanned = scanHistoryDom(activeRunAccountKey);
      const pageState = detectHistoryPageState(scanned.length);
      if (pageState !== 'ok') {
        endState = {
          status: pageState,
          coverageStatus: pageState,
          error:
            pageState === 'rate_limited'
              ? 'YouTube temporarily rate-limited or displayed a verification challenge.'
              : pageState === 'history_paused'
              ? 'YouTube Watch History is paused or turned off on this account.'
              : pageState === 'signed_out'
              ? 'Signed out of YouTube.'
              : null,
        };
        break;
      }

      const newBatch = [];
      let knownStreakAtTop = 0;
      let sawNewInThisScan = false;
      for (const ev of scanned) {
        if (ev.dateLabel) lastDateLabel = ev.dateLabel;
        if (ev.watchedAt) {
          const ms = Date.parse(ev.watchedAt);
          if (Number.isFinite(ms)) {
            if (!oldestWatchedAt || ms < Date.parse(oldestWatchedAt)) oldestWatchedAt = ev.watchedAt;
            if (!newestWatchedAt || ms > Date.parse(newestWatchedAt)) newestWatchedAt = ev.watchedAt;
          }
        }
        if (!discoveredKeys.has(ev.eventKey)) {
          discoveredKeys.add(ev.eventKey);
          if (ev.videoId) uniqueVideosSet.add(ev.videoId);
          if (ev.availability === 'deleted') totalDeleted++;
          else if (ev.availability === 'private') totalPrivate++;
          else if (ev.availability === 'unavailable') totalUnavailable++;

          if (mode === 'incremental' && knownKeys.has(ev.eventKey) && !sawNewInThisScan) {
            knownStreakAtTop++;
          } else {
            sawNewInThisScan = true;
            newBatch.push({ ...ev, capturedAtMs: Date.now() });
            lastEventKey = ev.eventKey;
          }
        } else if (mode === 'incremental' && knownKeys.has(ev.eventKey) && !sawNewInThisScan) {
          knownStreakAtTop++;
        }
      }

      allSeenEntriesStats = {
        uniqueVideos: uniqueVideosSet.size,
        repeatedViews: Math.max(0, discoveredKeys.size - uniqueVideosSet.size),
        deleted: totalDeleted,
        privateCount: totalPrivate,
        unavailable: totalUnavailable,
      };
      const effectiveDiscovered = Math.max(totalDiscovered, discoveredKeys.size);
      totalDiscovered = effectiveDiscovered;

      if (newBatch.length > 0) {
        chrome.runtime
          .sendMessage({
            type: 'YT_AUTO_EVENTS',
            runId: activeRunId,
            surface,
            accountKey: activeRunAccountKey,
            signedIn: true,
            backfillStatus: 'scanning',
            discoveredTotal: effectiveDiscovered,
            entries: newBatch,
          })
          .catch(() => {});
      }

      const curHeight = Math.max(
        document.documentElement?.scrollHeight || 0,
        document.body?.scrollHeight || 0,
      );
      const loadingNow = hasActiveSpinner();
      const hasCont = hasContinuationElement();

      // Check for incremental catch-up early stop (saves bandwidth & avoids re-scrolling everything!)
      if (mode === 'incremental' && knownStreakAtTop >= incrementalStopStreak && newBatch.length === 0 && scrollCount >= 1) {
        endState = { status: 'completed', coverageStatus: 'accessible_complete' };
        break;
      }

      if (discoveredKeys.size > lastCount || curHeight > lastHeight) {
        idleCount = 0;
        lastCount = discoveredKeys.size;
        lastHeight = curHeight;
      } else if (!loadingNow) {
        idleCount++;
      }

      scrollCount++;
      const boundarySample = Array.from(discoveredKeys).slice(-60);
      sendCheckpoint({
        runId: activeRunId,
        mode,
        accountKey: activeRunAccountKey,
        status: 'running',
        coverageStatus: 'partial',
        discoveredCount: effectiveDiscovered,
        stats: allSeenEntriesStats,
        scrollCount,
        lastScrollY: window.scrollY || 0,
        lastEventKey,
        lastDateLabel,
        oldestWatchedAt,
        newestWatchedAt,
        lastCheckpoint: `scroll:${scrollCount}${lastDateLabel ? ` • ${lastDateLabel}` : ''}`,
        recentBoundaryKeys: boundarySample,
      });

      if (idleCount >= maxIdleScrolls && !loadingNow && !hasCont) {
        endState = { status: 'completed', coverageStatus: 'accessible_complete' };
        break;
      }
      if (idleCount >= maxIdleScrolls + 4) {
        // Continuation element stuck or YouTube stalled — report PARTIAL honestly, NEVER 100%!
        endState = {
          status: 'completed',
          coverageStatus: hasCont || loadingNow ? 'partial' : 'accessible_complete',
          error: hasCont || loadingNow ? 'YouTube stopped loading older entries before reaching the end; will resume from checkpoint.' : null,
        };
        break;
      }

      // Click explicit pagination ("Show more") or Retry buttons when present
      const btnInfo = findClickablePaginationOrRetry();
      if (btnInfo) {
        if (!btnInfo.isRetry || retryClicks < maxRetryClicks) {
          if (btnInfo.isRetry) retryClicks++;
          try {
            btnInfo.el.click();
          } catch {
            // ignore click failures
          }
        }
      }

      scrollToBottomInstant();
      const jitterMs = Math.floor(Math.random() * 350);
      const waitMs = Math.min(6000, baseDelayMs + idleCount * 350 + jitterMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    if (!endState) {
      if (switchAborted) {
        endState = { status: 'interrupted', coverageStatus: 'partial', error: 'Account state changed during recovery.' };
      } else if (paused) {
        endState = { status: 'paused', coverageStatus: 'partial' };
      } else if (stopRequested) {
        endState = { status: 'stopped', coverageStatus: 'partial' };
      } else if (discoveredKeys.size >= maxItems) {
        endState = {
          status: 'completed',
          coverageStatus: 'partial',
          error: `Reached safety limit (${maxItems.toLocaleString()} entries). Checkpoint saved.`,
        };
      } else {
        endState = { status: 'completed', coverageStatus: 'partial' };
      }
    }

    sendCheckpoint({
      runId: activeRunId,
      mode,
      accountKey: activeRunAccountKey,
      status: endState.status,
      coverageStatus: endState.coverageStatus,
      discoveredCount: Math.max(totalDiscovered, discoveredKeys.size),
      stats: allSeenEntriesStats,
      scrollCount,
      lastScrollY: window.scrollY || 0,
      lastEventKey,
      lastDateLabel,
      oldestWatchedAt,
      newestWatchedAt,
      error: endState.error || null,
      lastCheckpoint: `scroll:${scrollCount}${lastDateLabel ? ` • ${lastDateLabel}` : ''}`,
      recentBoundaryKeys: Array.from(discoveredKeys).slice(-120),
    });

    running = false;
    activeRunAccountKey = '';
    activeRunId = '';
  }

  async function loadCoordinatorCheckpointOpts() {
    try {
      const r = await chrome.storage.local.get([COORDINATOR_KEY, BACKFILL_PAUSE_KEY]);
      if (r[BACKFILL_PAUSE_KEY]) return null;
      const coord = r[COORDINATOR_KEY];
      if (!coord || !coord.authorized || coord.userPaused) return null;
      const acct = detectAccountKey() || coord.activeAccountKey || '';
      const slot = acct && coord.checkpointsByAccount?.[acct] ? acct : '__default__';
      const cp = coord.checkpointsByAccount?.[slot] || null;
      const mode =
        cp && cp.status === 'completed' && cp.coverageStatus === 'accessible_complete'
          ? 'incremental'
          : 'full';
      return {
        runId: cp?.runId,
        mode,
        accountKey: acct,
        maxIdleScrolls: mode === 'incremental' ? 5 : 12,
        scrollDelayMs: mode === 'incremental' ? 1400 : 1700,
        resumeCheckpoint: cp
          ? {
              lastScrollY: cp.lastScrollY || 0,
              scrollCount: cp.scrollCount || 0,
              lastEventKey: cp.lastEventKey || '',
              lastDateLabel: cp.lastDateLabel || '',
              discoveredCount: cp.discoveredCount || 0,
              recentBoundaryKeys: cp.recentBoundaryKeys || [],
            }
          : null,
      };
    } catch {
      return null;
    }
  }

  function handleNavigationChange() {
    setTimeout(async () => {
      reportAccountStateIfChanged();
      if (detectHistorySurface()) {
        attachHistoryObserverIfNeeded();
        pushVisibleHistorySnapshot();
        const autoOpts = await loadCoordinatorCheckpointOpts();
        if (autoOpts && !running && !paused && isSignedInYouTubePage() === true) {
          void runRecoveryLoop(autoOpts);
        }
      } else {
        captureActiveWatchPageEvent(false);
      }
    }, 600);
  }

  window.addEventListener('yt-navigate-finish', handleNavigationChange);
  window.addEventListener('yt-page-data-updated', handleNavigationChange);
  window.addEventListener('popstate', handleNavigationChange);
  handleNavigationChange();

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'YT_PROBE_SESSION') {
      const signedIn = isSignedInYouTubePage();
      const accountKey = signedIn === true ? detectAccountKey() : '';
      sendResponse({
        ok: true,
        signedIn,
        accountKey,
        surface: detectHistorySurface(),
        url: location.href,
      });
      return;
    }

    if (msg.type === 'RECOVERY_START') {
      const surface = detectHistorySurface();
      if (!surface) {
        sendResponse({
          ok: false,
          error: 'Not currently on a YouTube History page.',
        });
        return;
      }
      if (detectSignedOutYouTube()) {
        sendResponse({
          ok: false,
          error: 'You appear to be signed out of YouTube. Sign in to resume automatic recovery.',
        });
        return;
      }
      void chrome.storage.local.set({ [BACKFILL_PAUSE_KEY]: false });
      void runRecoveryLoop(msg.opts || {});
      sendResponse({ ok: true, surface });
      return;
    }

    if (msg.type === 'RECOVERY_PAUSE') {
      paused = true;
      void chrome.storage.local.set({ [BACKFILL_PAUSE_KEY]: true });
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RECOVERY_STOP') {
      stopRequested = true;
      void chrome.storage.local.set({ [BACKFILL_PAUSE_KEY]: true });
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RECOVERY_ABORT_ACCOUNT_SWITCH') {
      switchAborted = true;
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'RECOVERY_SCAN_ONCE') {
      const scanned = scanHistoryDom(detectAccountKey());
      sendResponse({ ok: true, count: scanned.length, stats: computeStats(scanned) });
    }
  });
})();
