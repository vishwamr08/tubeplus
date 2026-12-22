/* TubePlus Automatic YouTube History Sync — MV3 Background Service Worker (v2.1.0)
 *
 * Fully automated, explicitly authorized recovery coordinator:
 *  - Detects eligible signed-in YouTube sessions without accessing cookies or tokens.
 *  - Requires one-time explicit user authorization (via popup or TubePlus UI button).
 *  - Opens or reuses a SINGLE controlled background YouTube History tab (never duplicates).
 *  - Coordinates automated scrolling/pagination recovery, checkpoints, and resumption
 *    across browser restarts, service worker termination, and interrupted runs.
 *  - Handles account switching and sign-out safely with per-account checkpoints.
 *  - Uses rate limits, exponential backoff, retry caps, and watchdog alarms.
 *  - Performs lightweight incremental catch-up after accessible history is complete.
 *  - Continues real-time sync of newly watched videos into TubePlus IndexedDB.
 *  - Never falsely reports 100% recovery when records are inaccessible or incomplete.
 *
 * Zero cookies permission, zero passwords, zero undocumented endpoint scraping.
 */
(() => {
  const EXT_VERSION = '2.1.0';
  const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
  const CONFIG_KEY = 'tubeplus_yt_recovery_config_v1';
  const QUEUE_KEY = 'tubeplus_yt_sync_queue_v2';
  const STATUS_KEY = 'tubeplus_yt_sync_status_v2';
  const COORDINATOR_KEY = 'tubeplus_yt_recovery_coordinator_v1';
  const BACKFILL_PAUSE_KEY = 'tubeplus_yt_backfill_paused_v1';

  const ALARM_FLUSH = 'tubeplus_sync_flush_alarm';
  const ALARM_WATCHDOG = 'tubeplus_recovery_watchdog_alarm';
  const ALARM_INCREMENTAL = 'tubeplus_incremental_catchup_alarm';

  const MAX_QUEUE_SIZE = 25000;
  const MAX_FALLBACK_STATE_ENTRIES = 2500;
  const MAX_BOUNDARY_KEYS = 250;
  const FLUSH_BATCH_SIZE = 120;

  const HISTORY_TAB_URL = 'https://www.youtube.com/feed/history';
  const HISTORY_TAB_PATTERNS = [
    'https://www.youtube.com/feed/history*',
    'https://youtube.com/feed/history*',
    'https://m.youtube.com/feed/history*',
  ];
  const YOUTUBE_TAB_PATTERNS = [
    'https://www.youtube.com/*',
    'https://youtube.com/*',
    'https://m.youtube.com/*',
  ];
  const TUBEPLUS_MATCHES = [
    'http://localhost:5173/*',
    'http://127.0.0.1:5173/*',
    'http://localhost:4173/*',
    'http://127.0.0.1:4173/*',
    'https://*.vercel.app/*',
    'https://tubeplus-frontend.onrender.com/*',
  ];

  const HEARTBEAT_STALE_MS = 90_000;
  const TAB_OPEN_COOLDOWN_MS = 60_000;
  const TAB_USER_CLOSED_COOLDOWN_MS = 5 * 60_000;
  const SIGNED_OUT_RETRY_MS = 10 * 60_000;
  const RATE_LIMIT_BASE_MS = 15 * 60_000;
  const ERROR_BACKOFF_BASE_MS = 60_000;
  const MAX_BACKOFF_MS = 60 * 60_000;
  const INCREMENTAL_INTERVAL_MINUTES = 360;
  const MAX_CONSECUTIVE_FAILURES = 6;
  const MAX_RETRIES_BEFORE_LONG_COOLDOWN = 4;

  const YOUTUBE_LIMIT_NOTE_COMPLETE =
    "Reached the end of YouTube's accessible History page. Deleted, private, paused-period, or older unexposed records are not retrievable from YouTube's interface.";
  const YOUTUBE_LIMIT_NOTE_PAUSED =
    'YouTube Watch History appears to be paused or turned off for this account, so YouTube does not expose historical entries.';
  const YOUTUBE_LIMIT_NOTE_PARTIAL =
    'Recovery is partial because YouTube has not finished returning accessible history yet; TubePlus will resume automatically from the last checkpoint.';
  const YOUTUBE_LIMIT_NOTE_RATE_LIMITED =
    'YouTube temporarily limited or challenged automated scrolling (e.g., CAPTCHA or rate limit). Recovery paused safely and will not bypass restrictions.';

  let flushing = false;
  let storageMutex = Promise.resolve();
  let openingTabPromise = null;

  function withStorageLock(fn) {
    const next = storageMutex.then(fn, fn);
    storageMutex = next.catch(() => {});
    return next;
  }

  async function getStored(keys) {
    return chrome.storage.local.get(keys);
  }

  async function setStored(obj) {
    return chrome.storage.local.set(obj);
  }

  function isTubePlusUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return (
      /^https?:\/\/(localhost|127\.0\.0\.1):(5173|4173)\//i.test(url) ||
      /^https:\/\/([a-z0-9-]+\.)?vercel\.app\//i.test(url) ||
      /^https:\/\/tubeplus-frontend\.onrender\.com\//i.test(url)
    );
  }

  function isYouTubeHistoryUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      return (
        (host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com') &&
        /^\/feed\/history(?:\/|$)/i.test(u.pathname)
      );
    } catch {
      return false;
    }
  }

  function isYouTubeUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      return host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com';
    } catch {
      return false;
    }
  }

  function isGoogleSignInUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /^https:\/\/accounts\.google\.com\//i.test(url);
  }

  function createEmptyCoordinator() {
    return {
      authorized: false,
      authorizedAt: null,
      authorizedBy: null,
      userPaused: false,
      activeAccountKey: '',
      signedIn: null,
      accountState: 'unknown', // unknown | checking | signed_in | signed_out | switched
      recoveryTabId: null,
      tabOwnedByExtension: false,
      lastTabOpenAt: 0,
      lastHeartbeatAt: 0,
      consecutiveFailures: 0,
      nextRetryAt: 0,
      backoffMs: 0,
      checkpointsByAccount: {},
      pendingSyncMeta: {},
    };
  }

  function createEmptyCheckpoint(accountKey, mode = 'full') {
    const now = new Date().toISOString();
    return {
      accountKey: accountKey || '',
      runId: `auto_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      mode, // full | incremental
      status: 'idle', // idle | starting | running | interrupted | completed | paused | signed_out | history_paused | empty | rate_limited | error
      coverageStatus: 'none', // none | partial | accessible_complete | history_paused | empty | signed_out | rate_limited | error
      discoveredCount: 0,
      importedCount: 0,
      duplicatesSkipped: 0,
      failedCount: 0,
      uniqueVideos: 0,
      repeatedViews: 0,
      deletedCount: 0,
      privateCount: 0,
      unavailableCount: 0,
      scrollCount: 0,
      lastScrollY: 0,
      lastEventKey: '',
      lastDateLabel: '',
      lastCheckpoint: '',
      lastCheckpointAt: null,
      oldestWatchedAt: null,
      newestWatchedAt: null,
      startedAt: null,
      updatedAt: now,
      completedAt: null,
      completedPassAt: null,
      lastError: null,
      youtubeLimitNote: null,
      recentBoundaryKeys: [],
    };
  }

  function normalizeCoordinator(raw) {
    const base = createEmptyCoordinator();
    if (!raw || typeof raw !== 'object') return base;
    return {
      ...base,
      ...raw,
      checkpointsByAccount:
        raw.checkpointsByAccount && typeof raw.checkpointsByAccount === 'object'
          ? { ...raw.checkpointsByAccount }
          : {},
      pendingSyncMeta:
        raw.pendingSyncMeta && typeof raw.pendingSyncMeta === 'object'
          ? { ...raw.pendingSyncMeta }
          : {},
    };
  }

  function getAcctSlotKey(accountKey) {
    return accountKey && String(accountKey).trim() ? String(accountKey).trim() : '__default__';
  }

  function getActiveCheckpoint(coord) {
    const key = getAcctSlotKey(coord.activeAccountKey);
    const cp = coord.checkpointsByAccount[key];
    return cp ? { ...createEmptyCheckpoint(coord.activeAccountKey), ...cp } : null;
  }

  function buildStatusSnapshot(coord, prevStatus = {}, queueLen = 0, overrides = {}) {
    const cp = getActiveCheckpoint(coord);
    const hasRunning = cp && (cp.status === 'running' || cp.status === 'starting');
    let derivedState = prevStatus.state || 'idle';

    if (overrides.state) {
      derivedState = overrides.state;
    } else if (!coord.authorized) {
      derivedState = queueLen > 0 ? 'queued' : 'awaiting_auth';
    } else if (coord.userPaused) {
      derivedState = 'paused';
    } else if (coord.signedIn === false) {
      derivedState = 'signed_out';
    } else if (cp?.status === 'rate_limited') {
      derivedState = 'rate_limited';
    } else if (cp?.status === 'history_paused') {
      derivedState = 'history_paused';
    } else if (cp?.status === 'error') {
      derivedState = 'error';
    } else if (hasRunning) {
      derivedState = 'recovering';
    } else if (queueLen > 0) {
      derivedState = flushing ? 'syncing' : 'queued';
    } else if (cp?.status === 'completed') {
      derivedState = 'synced';
    } else if (cp?.status === 'interrupted') {
      derivedState = 'resuming';
    } else {
      derivedState = prevStatus.lastSyncAt ? 'synced' : 'idle';
    }

    const totalSynced = Number(overrides.totalSynced ?? prevStatus.totalSynced ?? 0);
    const cpImported = Number(cp?.importedCount || 0);
    const cpDiscovered = Number(cp?.discoveredCount || 0);
    const cpDup = Number(cp?.duplicatesSkipped || 0);

    return {
      connected: true,
      extensionVersion: EXT_VERSION,
      state: derivedState,
      authorized: Boolean(coord.authorized),
      authorizedAt: coord.authorizedAt || null,
      userPaused: Boolean(coord.userPaused),
      queuedEvents: queueLen,
      totalSynced,
      retryCount: Number(overrides.retryCount ?? coord.consecutiveFailures ?? prevStatus.retryCount ?? 0),
      signedIn: coord.signedIn,
      accountState: coord.accountState || (coord.signedIn === true ? 'signed_in' : coord.signedIn === false ? 'signed_out' : 'unknown'),
      accountKey: coord.activeAccountKey || '',
      activeTabOpen: coord.recoveryTabId !== null,
      recoveryState: cp?.status || (coord.authorized ? 'idle' : 'awaiting_auth'),
      recoveryMode: cp?.mode || 'full',
      coverageStatus: cp?.coverageStatus || 'none',
      recoveryStartedAt: cp?.startedAt || null,
      recoveryCompletedAt: cp?.completedAt || null,
      discoveredCount: cpDiscovered,
      importedCount: cpImported,
      duplicatesSkipped: cpDup,
      failedCount: Number(cp?.failedCount || 0),
      scrollCount: Number(cp?.scrollCount || 0),
      lastCheckpoint: cp?.lastCheckpoint || null,
      lastCheckpointAt: cp?.lastCheckpointAt || null,
      oldestWatchedAt: cp?.oldestWatchedAt || null,
      newestWatchedAt: cp?.newestWatchedAt || null,
      nextRetryAt: coord.nextRetryAt > Date.now() ? new Date(coord.nextRetryAt).toISOString() : null,
      youtubeLimitNote: cp?.youtubeLimitNote || null,
      lastSyncAt: overrides.lastSyncAt ?? prevStatus.lastSyncAt ?? null,
      lastLatencyMs: overrides.lastLatencyMs ?? prevStatus.lastLatencyMs ?? null,
      lastError: overrides.lastError !== undefined ? overrides.lastError : cp?.lastError ?? prevStatus.lastError ?? null,
      backfillStatus: cp?.status || 'idle',
      autoCollect: Boolean(coord.authorized && !coord.userPaused),
      updatedAt: new Date().toISOString(),
    };
  }

  async function persistAndBroadcastStatus(overrides = {}) {
    const snap = await withStorageLock(async () => {
      const res = await getStored([COORDINATOR_KEY, STATUS_KEY, QUEUE_KEY]);
      const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
      const queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
      const next = buildStatusSnapshot(coord, res[STATUS_KEY] || {}, queue.length, overrides);
      await setStored({ [STATUS_KEY]: next });
      return next;
    });
    void broadcastStatusToTubePlusTabs(snap);
    chrome.runtime.sendMessage({ type: 'AUTO_STATUS_UPDATED', status: snap }).catch(() => {});
    return snap;
  }

  async function updateCoordinator(mutator) {
    return withStorageLock(async () => {
      const res = await getStored([COORDINATOR_KEY, STATUS_KEY, QUEUE_KEY]);
      const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
      await mutator(coord);
      const queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
      const nextStatus = buildStatusSnapshot(coord, res[STATUS_KEY] || {}, queue.length);
      await setStored({ [COORDINATOR_KEY]: coord, [STATUS_KEY]: nextStatus });
      return { coord, status: nextStatus };
    }).then((out) => {
      void broadcastStatusToTubePlusTabs(out.status);
      chrome.runtime.sendMessage({ type: 'AUTO_STATUS_UPDATED', status: out.status }).catch(() => {});
      return out;
    });
  }

  async function getTubePlusTabs() {
    try {
      const tabs = await chrome.tabs.query({ url: TUBEPLUS_MATCHES });
      return tabs.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
    } catch {
      return [];
    }
  }

  async function broadcastStatusToTubePlusTabs(status) {
    const tabs = await getTubePlusTabs();
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      chrome.tabs.sendMessage(tab.id, { type: 'TUBEPLUS_BRIDGE_STATUS', status }).catch(() => {});
    }
  }

  function mergeBoundaryKeys(existing, incoming) {
    const set = new Set(Array.isArray(existing) ? existing : []);
    for (const k of incoming) {
      if (k) set.add(k);
    }
    const arr = Array.from(set);
    return arr.length > MAX_BOUNDARY_KEYS ? arr.slice(arr.length - MAX_BOUNDARY_KEYS) : arr;
  }

  function mergeEntryMeta(prev, enriched) {
    return {
      ...prev,
      title: prev.title && !prev.title.startsWith('[') ? prev.title : enriched.title || prev.title,
      channelName: prev.channelName || enriched.channelName,
      channelAvatar: prev.channelAvatar || enriched.channelAvatar,
      channelId: prev.channelId || enriched.channelId,
      channelUrl: prev.channelUrl || enriched.channelUrl,
      thumbnailUrl: prev.thumbnailUrl || enriched.thumbnailUrl,
      durationSeconds: prev.durationSeconds || enriched.durationSeconds,
      durationText: prev.durationText || enriched.durationText,
      accountKey: prev.accountKey || enriched.accountKey,
    };
  }

  function computeEntryStats(entries) {
    const seenVideos = new Set();
    let deleted = 0;
    let privateCount = 0;
    let unavailable = 0;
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
      deleted,
      privateCount,
      unavailable,
    };
  }

  async function enqueueEvents(incoming, meta = {}) {
    if (!Array.isArray(incoming) || incoming.length === 0) {
      return { queued: 0, queueLen: 0 };
    }

    const result = await withStorageLock(async () => {
      const res = await getStored([QUEUE_KEY, STATE_KEY, COORDINATOR_KEY, STATUS_KEY]);
      const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
      const queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
      const queueIndexByKey = new Map();
      queue.forEach((e, idx) => {
        if (e && e.eventKey) queueIndexByKey.set(e.eventKey, idx);
      });

      const st = res[STATE_KEY] || { entries: [], scrollCount: 0, stats: {} };
      const stateEntries = Array.isArray(st.entries) ? st.entries : [];
      const stateIndexByKey = new Map();
      stateEntries.forEach((e, idx) => {
        if (e && e.eventKey) stateIndexByKey.set(e.eventKey, idx);
      });

      const effectiveAcct = meta.accountKey || coord.activeAccountKey || st.accountKey || '';
      const slotKey = getAcctSlotKey(effectiveAcct);
      const cp = coord.checkpointsByAccount[slotKey]
        ? { ...createEmptyCheckpoint(effectiveAcct), ...coord.checkpointsByAccount[slotKey] }
        : createEmptyCheckpoint(effectiveAcct);

      const seenRunKeys = new Set(Array.isArray(cp.recentBoundaryKeys) ? cp.recentBoundaryKeys : []);
      let addedToQueue = 0;
      let newBoundaryKeys = [];
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      for (const ev of incoming) {
        if (!ev || !ev.eventKey) continue;
        const acct = ev.accountKey || effectiveAcct;
        const enriched = {
          ...ev,
          capturedAtMs: ev.capturedAtMs || nowMs,
          accountKey: acct,
          recoveryRunId: meta.runId || ev.recoveryRunId || cp.runId,
        };

        if (!seenRunKeys.has(enriched.eventKey)) {
          seenRunKeys.add(enriched.eventKey);
          newBoundaryKeys.push(enriched.eventKey);
        }

        const existingQIdx = queueIndexByKey.get(enriched.eventKey);
        if (existingQIdx === undefined) {
          queueIndexByKey.set(enriched.eventKey, queue.length);
          queue.push(enriched);
          addedToQueue++;
        } else {
          queue[existingQIdx] = mergeEntryMeta(queue[existingQIdx], enriched);
        }

        const existingSIdx = stateIndexByKey.get(enriched.eventKey);
        if (existingSIdx === undefined) {
          stateIndexByKey.set(enriched.eventKey, stateEntries.length);
          stateEntries.push(enriched);
        } else {
          stateEntries[existingSIdx] = mergeEntryMeta(stateEntries[existingSIdx], enriched);
        }

        if (enriched.watchedAt) {
          const ms = Date.parse(enriched.watchedAt);
          if (Number.isFinite(ms)) {
            if (!cp.oldestWatchedAt || ms < Date.parse(cp.oldestWatchedAt)) {
              cp.oldestWatchedAt = enriched.watchedAt;
            }
            if (!cp.newestWatchedAt || ms > Date.parse(cp.newestWatchedAt)) {
              cp.newestWatchedAt = enriched.watchedAt;
            }
          }
        }
      }

      const trimmedQueue = queue.length > MAX_QUEUE_SIZE ? queue.slice(queue.length - MAX_QUEUE_SIZE) : queue;
      // Keep STATE_KEY bounded so chrome.storage.local never hits the 10MB quota
      const trimmedState =
        stateEntries.length > MAX_FALLBACK_STATE_ENTRIES
          ? stateEntries.slice(stateEntries.length - MAX_FALLBACK_STATE_ENTRIES)
          : stateEntries;

      if (meta.runId) cp.runId = meta.runId;
      if (effectiveAcct && !coord.activeAccountKey) coord.activeAccountKey = effectiveAcct;
      if (meta.signedIn === true) {
        coord.signedIn = true;
        coord.accountState = 'signed_in';
      }
      if (meta.discoveredTotal && meta.discoveredTotal > cp.discoveredCount) {
        cp.discoveredCount = meta.discoveredTotal;
      } else if (addedToQueue > 0) {
        cp.discoveredCount = Math.max(cp.discoveredCount, cp.importedCount + cp.duplicatesSkipped + addedToQueue);
      }
      if (meta.backfillStatus && meta.backfillStatus !== 'watching') {
        cp.status = meta.backfillStatus === 'scanning' ? 'running' : meta.backfillStatus;
      }
      if (newBoundaryKeys.length > 0) {
        cp.recentBoundaryKeys = mergeBoundaryKeys(cp.recentBoundaryKeys, newBoundaryKeys);
        cp.lastEventKey = newBoundaryKeys[newBoundaryKeys.length - 1];
      }
      cp.updatedAt = nowIso;
      if (!cp.startedAt && meta.backfillStatus === 'scanning') {
        cp.startedAt = nowIso;
      }
      coord.checkpointsByAccount[slotKey] = cp;
      coord.lastHeartbeatAt = nowMs;

      const stats = computeEntryStats(trimmedState);
      const nextState = {
        ...st,
        runId: cp.runId,
        status: meta.backfillStatus || st.status || 'watching',
        surface: meta.surface || st.surface || 'desktop',
        accountKey: effectiveAcct,
        updatedAt: nowIso,
        stats: {
          ...stats,
          totalEvents: Math.max(stats.totalEvents, cp.discoveredCount),
        },
        entries: trimmedState,
      };

      const nextStatus = buildStatusSnapshot(coord, res[STATUS_KEY] || {}, trimmedQueue.length, {
        state: trimmedQueue.length > 0 ? 'syncing' : undefined,
      });

      await setStored({
        [QUEUE_KEY]: trimmedQueue,
        [STATE_KEY]: nextState,
        [COORDINATOR_KEY]: coord,
        [STATUS_KEY]: nextStatus,
      });
      return { addedToQueue, queueLen: trimmedQueue.length, nextState, nextStatus };
    });

    chrome.runtime.sendMessage({ type: 'RECOVERY_PROGRESS', state: result.nextState }).catch(() => {});
    chrome.runtime.sendMessage({ type: 'AUTO_STATUS_UPDATED', status: result.nextStatus }).catch(() => {});
    void broadcastStatusToTubePlusTabs(result.nextStatus);

    if (result.queueLen > 0) {
      void flushQueueToTubePlusTabs();
    }
    return { queued: result.addedToQueue, queueLen: result.queueLen };
  }

  async function dequeueAckedKeys(ackedSet) {
    return withStorageLock(async () => {
      const res = await getStored([QUEUE_KEY]);
      const current = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
      const remaining = current.filter((e) => !ackedSet.has(e.eventKey));
      await setStored({ [QUEUE_KEY]: remaining });
      return remaining;
    });
  }

  async function recordAckMetrics(batch, ack) {
    const added = Number(ack.added || 0);
    const dup = Number(ack.duplicatesSkipped || 0);
    const failed = Number(ack.failed || 0);
    const batchLatency = Number(ack.latencyMs ?? 0);

    await withStorageLock(async () => {
      const res = await getStored([COORDINATOR_KEY, STATUS_KEY, QUEUE_KEY]);
      const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
      const prevStatus = res[STATUS_KEY] || {};
      const queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];

      const acctCounts = new Map();
      for (const ev of batch) {
        const k = getAcctSlotKey(ev.accountKey || coord.activeAccountKey);
        acctCounts.set(k, (acctCounts.get(k) || 0) + 1);
      }
      const totalInBatch = Math.max(1, batch.length);
      for (const [slotKey, cnt] of acctCounts.entries()) {
        const cp = coord.checkpointsByAccount[slotKey]
          ? { ...createEmptyCheckpoint(slotKey === '__default__' ? '' : slotKey), ...coord.checkpointsByAccount[slotKey] }
          : createEmptyCheckpoint(slotKey === '__default__' ? '' : slotKey);
        const share = cnt / totalInBatch;
        // Single-account batch gets exact integer counts directly
        if (acctCounts.size === 1) {
          cp.importedCount = Number(cp.importedCount || 0) + added;
          cp.duplicatesSkipped = Number(cp.duplicatesSkipped || 0) + dup;
          cp.failedCount = Number(cp.failedCount || 0) + failed;
        } else {
          cp.importedCount = Number(cp.importedCount || 0) + Math.round(added * share);
          cp.duplicatesSkipped = Number(cp.duplicatesSkipped || 0) + Math.round(dup * share);
          cp.failedCount = Number(cp.failedCount || 0) + Math.round(failed * share);
        }
        cp.updatedAt = new Date().toISOString();
        coord.checkpointsByAccount[slotKey] = cp;
      }

      const nextStatus = buildStatusSnapshot(coord, prevStatus, queue.length, {
        totalSynced: Number(prevStatus.totalSynced || 0) + added,
        lastSyncAt: new Date().toISOString(),
        lastLatencyMs: batchLatency,
        lastError: null,
      });

      await setStored({ [COORDINATOR_KEY]: coord, [STATUS_KEY]: nextStatus });
    });
  }

  async function flushQueueToTubePlusTabs() {
    if (flushing) return;
    flushing = true;
    try {
      const initial = await getStored([QUEUE_KEY, COORDINATOR_KEY, STATUS_KEY]);
      let queue = Array.isArray(initial[QUEUE_KEY]) ? initial[QUEUE_KEY] : [];
      if (queue.length === 0) {
        await persistAndBroadcastStatus({ retryCount: 0 });
        return;
      }

      const tabs = await getTubePlusTabs();
      const targetTabs = tabs.filter((t) => typeof t.id === 'number');
      if (targetTabs.length === 0) {
        await persistAndBroadcastStatus({ state: 'queued', lastError: null });
        scheduleFlushAlarm(1);
        return;
      }

      const allAckedKeys = new Set();
      let maxObservedLatencyMs = 0;

      while (queue.length > 0) {
        const batch = queue.slice(0, FLUSH_BATCH_SIZE);
        const coord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
        const activeCp = getActiveCheckpoint(coord);
        const primaryAcct = batch[0]?.accountKey || coord.activeAccountKey || '';
        const batchSlot = coord.checkpointsByAccount[getAcctSlotKey(primaryAcct)];
        const batchRunId = batch[0]?.recoveryRunId || batchSlot?.runId || activeCp?.runId || undefined;
        const syncId = `sync_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const sentAtMs = Date.now();
        let batchAcked = false;
        let ackData = null;

        for (const tab of targetTabs) {
          try {
            const ack = await chrome.tabs.sendMessage(tab.id, {
              type: 'TUBEPLUS_BRIDGE_EVENTS',
              syncId,
              sentAtMs,
              runId: batchRunId,
              accountKey: primaryAcct,
              coverageStatus: batchSlot?.coverageStatus || activeCp?.coverageStatus || 'partial',
              discoveredCount: batchSlot?.discoveredCount || activeCp?.discoveredCount || 0,
              entries: batch,
            });
            if (ack && ack.ok) {
              batchAcked = true;
              ackData = ack;
              const batchLatency = Number(ack.latencyMs ?? Date.now() - sentAtMs);
              if (batchLatency > maxObservedLatencyMs) maxObservedLatencyMs = batchLatency;
              break;
            }
          } catch {
            // Try next open TubePlus tab
          }
        }

        if (!batchAcked) {
          const curStatus = (await getStored([STATUS_KEY]))[STATUS_KEY] || {};
          const prevRetry = Number(curStatus.retryCount || 0) + 1;
          await persistAndBroadcastStatus({
            state: 'retrying',
            retryCount: prevRetry,
            lastError: 'TubePlus tab did not acknowledge sync; will retry automatically.',
          });
          scheduleFlushAlarm(Math.min(5, prevRetry));
          return;
        }

        const batchKeySet = new Set(batch.map((e) => e.eventKey));
        for (const k of batchKeySet) allAckedKeys.add(k);
        await recordAckMetrics(batch, {
          ...ackData,
          latencyMs: ackData?.latencyMs ?? Date.now() - sentAtMs,
        });
        queue = await dequeueAckedKeys(batchKeySet);
      }

      await persistAndBroadcastStatus({
        lastSyncAt: new Date().toISOString(),
        lastLatencyMs: maxObservedLatencyMs,
        retryCount: 0,
        lastError: null,
      });
      chrome.alarms.clear(ALARM_FLUSH).catch(() => {});

      void tryOptionalBackendSync(Array.from(allAckedKeys));
    } finally {
      flushing = false;
    }
  }

  async function tryOptionalBackendSync(recentKeys) {
    if (!recentKeys || recentKeys.length === 0) return;
    const res = await getStored([CONFIG_KEY, STATE_KEY]);
    const cfg = res[CONFIG_KEY];
    if (!cfg || !cfg.autoSync || !cfg.syncToken || !/^https?:\/\//i.test(cfg.backendUrl || '')) {
      return;
    }
    const st = res[STATE_KEY];
    const keySet = new Set(recentKeys);
    const entries = (st?.entries || []).filter((e) => keySet.has(e.eventKey));
    if (!entries.length) return;
    const base = cfg.backendUrl.replace(/\/$/, '');
    for (let i = 0; i < entries.length; i += 200) {
      const chunk = entries.slice(i, i + 200);
      try {
        await fetch(`${base}/api/user/history/recovery/batch`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.syncToken}`,
          },
          body: JSON.stringify({
            runId: st.runId || 'auto_sync',
            source: 'chrome_extension',
            batchIndex: Math.floor(i / 200),
            entries: chunk,
          }),
        });
      } catch {
        // Optional backend sync never blocks local IndexedDB sync
      }
    }
  }

  function scheduleFlushAlarm(delayMinutes = 1) {
    chrome.alarms.create(ALARM_FLUSH, { delayInMinutes: Math.max(0.5, delayMinutes) });
  }

  function scheduleWatchdogAlarm(delayMinutes = 1) {
    chrome.alarms.create(ALARM_WATCHDOG, { delayInMinutes: Math.max(1, delayMinutes) });
  }

  function scheduleIncrementalAlarm(delayMinutes = INCREMENTAL_INTERVAL_MINUTES) {
    chrome.alarms.create(ALARM_INCREMENTAL, { delayInMinutes: Math.max(30, delayMinutes) });
  }

  async function ensureContentScriptOnTab(tabId) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      return true;
    } catch {
      return false;
    }
  }

  async function maybeCloseOwnedRecoveryTab(reason = 'done') {
    let tabToClose = null;
    await updateCoordinator((coord) => {
      if (coord.tabOwnedByExtension && typeof coord.recoveryTabId === 'number') {
        tabToClose = coord.recoveryTabId;
        coord.recoveryTabId = null;
        coord.tabOwnedByExtension = false;
      } else if (reason === 'revoke') {
        coord.recoveryTabId = null;
        coord.tabOwnedByExtension = false;
      }
    });
    if (typeof tabToClose === 'number') {
      try {
        await chrome.tabs.remove(tabToClose);
      } catch {
        // Already closed
      }
    }
  }

  async function sendStartToHistoryTab(tabId, opts = {}) {
    await ensureContentScriptOnTab(tabId);
    try {
      const res = await chrome.tabs.sendMessage(tabId, {
        type: 'RECOVERY_START',
        opts,
      });
      return res || { ok: false, error: 'No response from YouTube History tab.' };
    } catch (err) {
      return { ok: false, error: String(err?.message || 'Unable to message YouTube History tab.') };
    }
  }

  async function ensureRecoveryTab({ bypassCooldown = false } = {}) {
    if (openingTabPromise) return openingTabPromise;

    openingTabPromise = (async () => {
      const res = await getStored([COORDINATOR_KEY]);
      const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
      if (!coord.authorized || coord.userPaused) {
        return { ok: false, skipped: true, reason: !coord.authorized ? 'not_authorized' : 'user_paused' };
      }

      // 1. Check tracked recovery tab ID first
      if (typeof coord.recoveryTabId === 'number') {
        try {
          const existing = await chrome.tabs.get(coord.recoveryTabId);
          if (existing && typeof existing.id === 'number') {
            if (isGoogleSignInUrl(existing.url)) {
              await handleDetectedSignOut('redirected_to_login');
              return { ok: false, skipped: true, reason: 'signed_out' };
            }
            if (isYouTubeHistoryUrl(existing.url)) {
              return { ok: true, tabId: existing.id, reused: true, url: existing.url };
            }
          }
        } catch {
          // Tracked tab no longer exists; clear reference below
        }
      }

      // 2. Reuse any existing YouTube History tab so we NEVER open repeated tabs
      let historyTabs = [];
      try {
        historyTabs = await chrome.tabs.query({ url: HISTORY_TAB_PATTERNS });
      } catch {
        historyTabs = [];
      }
      const reusable = historyTabs.find((t) => typeof t.id === 'number');
      if (reusable) {
        await updateCoordinator((c) => {
          c.recoveryTabId = reusable.id;
          // Preserve ownership if it was already our tab ID
          if (coord.recoveryTabId !== reusable.id) {
            c.tabOwnedByExtension = false;
          }
        });
        return { ok: true, tabId: reusable.id, reused: true, url: reusable.url };
      }

      // 3. Respect cooldown before creating a new background tab
      const now = Date.now();
      if (!bypassCooldown && coord.lastTabOpenAt && now - coord.lastTabOpenAt < TAB_OPEN_COOLDOWN_MS) {
        return { ok: false, skipped: true, reason: 'cooldown' };
      }
      if (!bypassCooldown && coord.nextRetryAt && now < coord.nextRetryAt) {
        return { ok: false, skipped: true, reason: 'backoff' };
      }

      // 4. Open ONE controlled background tab (active: false)
      try {
        const created = await chrome.tabs.create({ url: HISTORY_TAB_URL, active: false });
        if (!created || typeof created.id !== 'number') {
          return { ok: false, error: 'Failed to create YouTube History tab.' };
        }
        await updateCoordinator((c) => {
          c.recoveryTabId = created.id;
          c.tabOwnedByExtension = true;
          c.lastTabOpenAt = Date.now();
          c.lastHeartbeatAt = Date.now();
        });
        return { ok: true, tabId: created.id, created: true, url: created.url || HISTORY_TAB_URL };
      } catch (err) {
        return { ok: false, error: String(err?.message || 'Unable to open YouTube History tab.') };
      }
    })();

    try {
      return await openingTabPromise;
    } finally {
      openingTabPromise = null;
    }
  }

  async function probeOpenYouTubeTabsForSession() {
    let tabs = [];
    try {
      tabs = await chrome.tabs.query({ url: YOUTUBE_TAB_PATTERNS });
    } catch {
      return null;
    }
    if (!tabs.length) return null;
    // Prefer a history tab, then active tab
    tabs.sort((a, b) => {
      const ah = isYouTubeHistoryUrl(a.url) ? 2 : a.active ? 1 : 0;
      const bh = isYouTubeHistoryUrl(b.url) ? 2 : b.active ? 1 : 0;
      return bh - ah;
    });
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      try {
        await ensureContentScriptOnTab(tab.id);
        const res = await chrome.tabs.sendMessage(tab.id, { type: 'YT_PROBE_SESSION' });
        if (res && res.ok && res.signedIn !== null && res.signedIn !== undefined) {
          return res;
        }
      } catch {
        // Ignore non-injectable/discarded tabs
      }
    }
    return null;
  }

  async function handleDetectedSignOut(reason = 'signed_out') {
    await updateCoordinator((coord) => {
      coord.signedIn = false;
      coord.accountState = 'signed_out';
      coord.nextRetryAt = Date.now() + SIGNED_OUT_RETRY_MS;
      const slotKey = getAcctSlotKey(coord.activeAccountKey);
      if (coord.checkpointsByAccount[slotKey]) {
        const cp = { ...coord.checkpointsByAccount[slotKey] };
        if (cp.status === 'running' || cp.status === 'starting') {
          cp.status = 'signed_out';
          cp.coverageStatus = cp.discoveredCount > 0 ? 'partial' : 'signed_out';
          cp.lastError = 'Signed out of YouTube. Sign in to resume automatic history recovery from your saved checkpoint.';
          cp.updatedAt = new Date().toISOString();
          coord.checkpointsByAccount[slotKey] = cp;
        }
      } else {
        const cp = createEmptyCheckpoint(coord.activeAccountKey);
        cp.status = 'signed_out';
        cp.coverageStatus = 'signed_out';
        cp.lastError =
          reason === 'redirected_to_login'
            ? 'YouTube redirected to Google Sign-In. Sign in to resume automatic recovery.'
            : 'Signed out of YouTube. Sign in to resume automatic history recovery.';
        coord.checkpointsByAccount[slotKey] = cp;
      }
    });
    await maybeCloseOwnedRecoveryTab('signed_out');
    scheduleWatchdogAlarm(Math.round(SIGNED_OUT_RETRY_MS / 60_000));
  }

  async function orchestrateRecovery({
    trigger = 'auto',
    bypassCooldown = false,
    forceFull = false,
    preferIncremental = false,
  } = {}) {
    const res = await getStored([COORDINATOR_KEY]);
    const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
    if (!coord.authorized || coord.userPaused) {
      await persistAndBroadcastStatus();
      return { ok: false, skipped: true };
    }

    const now = Date.now();
    if (!bypassCooldown && coord.nextRetryAt && now < coord.nextRetryAt) {
      scheduleWatchdogAlarm(Math.max(1, Math.ceil((coord.nextRetryAt - now) / 60_000)));
      return { ok: false, skipped: true, reason: 'backoff' };
    }

    // If a run is already healthy & heartbeating recently, do not disturb it
    const activeCp = getActiveCheckpoint(coord);
    const isRunning = activeCp && (activeCp.status === 'running' || activeCp.status === 'starting');
    if (isRunning && !forceFull && coord.recoveryTabId !== null && now - (coord.lastHeartbeatAt || 0) < HEARTBEAT_STALE_MS) {
      scheduleWatchdogAlarm(1);
      return { ok: true, alreadyRunning: true };
    }

    // Probe any open YouTube tab first to check signed-in session without opening a tab prematurely
    const probe = await probeOpenYouTubeTabsForSession();
    if (probe) {
      if (probe.signedIn === false) {
        await handleDetectedSignOut('probe_signed_out');
        return { ok: false, reason: 'signed_out' };
      }
      if (probe.signedIn === true) {
        await updateCoordinator((c) => {
          c.signedIn = true;
          c.accountState = 'signed_in';
          if (probe.accountKey) {
            if (c.activeAccountKey && c.activeAccountKey !== probe.accountKey) {
              // Account switched! Preserve previous account's checkpoint cleanly
              const prevSlot = getAcctSlotKey(c.activeAccountKey);
              if (c.checkpointsByAccount[prevSlot]?.status === 'running') {
                c.checkpointsByAccount[prevSlot] = {
                  ...c.checkpointsByAccount[prevSlot],
                  status: 'interrupted',
                  coverageStatus: 'partial',
                  updatedAt: new Date().toISOString(),
                };
              }
              c.accountState = 'switched';
            }
            c.activeAccountKey = probe.accountKey;
          }
        });
      }
    } else if (coord.signedIn === false && !bypassCooldown) {
      return { ok: false, skipped: true, reason: 'signed_out' };
    }

    // Re-read coordinator after probe
    const freshCoord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
    const slotKey = getAcctSlotKey(freshCoord.activeAccountKey);
    const cp = freshCoord.checkpointsByAccount[slotKey]
      ? { ...createEmptyCheckpoint(freshCoord.activeAccountKey), ...freshCoord.checkpointsByAccount[slotKey] }
      : createEmptyCheckpoint(freshCoord.activeAccountKey, 'full');

    // Decide mode: full backfill if never completed or interrupted; incremental catch-up otherwise
    let mode = 'full';
    if (!forceFull) {
      if (preferIncremental || (cp.status === 'completed' && cp.coverageStatus === 'accessible_complete')) {
        if (trigger === 'watchdog' || trigger === 'startup' || trigger === 'bridge_ready') {
          if (cp.completedPassAt && now - Date.parse(cp.completedPassAt) < 15 * 60_000) {
            // Recently completed accessible pass; just schedule next periodic incremental check
            scheduleIncrementalAlarm();
            return { ok: true, recentlyCompleted: true };
          }
        }
        mode = 'incremental';
      } else if (cp.status === 'history_paused' && trigger === 'watchdog') {
        scheduleIncrementalAlarm();
        return { ok: true, historyPaused: true };
      }
    }

    // Mark starting & ensure single controlled background history tab
    const tabRes = await ensureRecoveryTab({ bypassCooldown });
    if (!tabRes.ok) {
      if (tabRes.reason === 'cooldown' || tabRes.reason === 'backoff') {
        scheduleWatchdogAlarm(2);
      }
      return tabRes;
    }

    const updatedOut = await updateCoordinator((c) => {
      const sk = getAcctSlotKey(c.activeAccountKey);
      const existing = c.checkpointsByAccount[sk]
        ? { ...createEmptyCheckpoint(c.activeAccountKey, mode), ...c.checkpointsByAccount[sk] }
        : createEmptyCheckpoint(c.activeAccountKey, mode);
      const nowIso = new Date().toISOString();
      if (mode === 'full' && (!existing.runId || forceFull || existing.status === 'completed')) {
        existing.runId = `auto_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        existing.startedAt = nowIso;
        existing.completedAt = null;
        if (forceFull) {
          existing.scrollCount = 0;
          existing.lastScrollY = 0;
          existing.lastEventKey = '';
          existing.recentBoundaryKeys = [];
        }
      } else if (mode === 'incremental') {
        existing.runId = `inc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        if (!existing.startedAt) existing.startedAt = nowIso;
      } else if (!existing.startedAt) {
        existing.startedAt = nowIso;
      }
      existing.mode = mode;
      existing.status = 'starting';
      existing.coverageStatus = existing.coverageStatus === 'accessible_complete' && mode === 'incremental' ? 'accessible_complete' : 'partial';
      existing.lastError = null;
      existing.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PARTIAL;
      existing.updatedAt = nowIso;
      c.checkpointsByAccount[sk] = existing;
      c.lastHeartbeatAt = Date.now();
    });

    const latestCp = getActiveCheckpoint(updatedOut.coord);
    const startPayload = {
      runId: latestCp?.runId,
      mode,
      accountKey: freshCoord.activeAccountKey || '',
      maxIdleScrolls: mode === 'incremental' ? 5 : 12,
      scrollDelayMs: mode === 'incremental' ? 1400 : 1700,
      resumeCheckpoint: latestCp
        ? {
            lastScrollY: latestCp.lastScrollY || 0,
            scrollCount: latestCp.scrollCount || 0,
            lastEventKey: latestCp.lastEventKey || '',
            lastDateLabel: latestCp.lastDateLabel || '',
            discoveredCount: latestCp.discoveredCount || 0,
            recentBoundaryKeys: latestCp.recentBoundaryKeys || [],
          }
        : null,
    };

    // If tab was freshly created, tabs.onUpdated(status='complete') will kick off RECOVERY_START
    if (tabRes.created) {
      scheduleWatchdogAlarm(1);
      return { ok: true, pendingLoad: true, tabId: tabRes.tabId, mode };
    }

    const msgRes = await sendStartToHistoryTab(tabRes.tabId, startPayload);
    if (!msgRes?.ok && msgRes?.error?.toLowerCase().includes('signed out')) {
      await handleDetectedSignOut('history_signed_out');
      return { ok: false, reason: 'signed_out' };
    }
    scheduleWatchdogAlarm(1);
    return { ok: Boolean(msgRes?.ok), tabId: tabRes.tabId, mode, error: msgRes?.error };
  }

  async function handleAccountStatusMessage(msg, sender) {
    const signedIn = msg.signedIn;
    const newAcct = (msg.accountKey || '').trim();
    const isHistoryTab = sender?.tab?.url ? isYouTubeHistoryUrl(sender.tab.url) : false;

    if (signedIn === false) {
      await handleDetectedSignOut('content_signed_out');
      return;
    }

    if (signedIn === null || signedIn === undefined) {
      return;
    }

    let accountSwitched = false;
    let shouldTriggerRecovery = false;
    let oldTabToStop = null;

    await updateCoordinator((coord) => {
      const prevAcct = coord.activeAccountKey || '';
      coord.signedIn = true;

      if (newAcct && prevAcct && newAcct !== prevAcct) {
        accountSwitched = true;
        coord.accountState = 'switched';
        const prevSlot = getAcctSlotKey(prevAcct);
        if (coord.checkpointsByAccount[prevSlot]) {
          const prevCp = { ...coord.checkpointsByAccount[prevSlot] };
          if (prevCp.status === 'running' || prevCp.status === 'starting') {
            prevCp.status = 'interrupted';
            prevCp.coverageStatus = 'partial';
            prevCp.lastCheckpoint = `switched_from:${prevCp.scrollCount || 0}`;
            prevCp.updatedAt = new Date().toISOString();
            coord.checkpointsByAccount[prevSlot] = prevCp;
          }
        }
        oldTabToStop = coord.recoveryTabId;
        coord.activeAccountKey = newAcct;
        coord.nextRetryAt = 0;
        coord.consecutiveFailures = 0;
      } else {
        coord.accountState = 'signed_in';
        if (newAcct && !prevAcct) {
          // Migrate __default__ checkpoint created before account handle hydrated
          const defSlot = coord.checkpointsByAccount['__default__'];
          const namedSlot = coord.checkpointsByAccount[newAcct];
          if (defSlot && !namedSlot) {
            coord.checkpointsByAccount[newAcct] = { ...defSlot, accountKey: newAcct };
            delete coord.checkpointsByAccount['__default__'];
          }
          coord.activeAccountKey = newAcct;
        }
        if (coord.nextRetryAt > Date.now() && coord.consecutiveFailures === 0) {
          coord.nextRetryAt = 0;
        }
      }

      if (coord.authorized && !coord.userPaused) {
        const curSlot = getAcctSlotKey(coord.activeAccountKey);
        const curCp = coord.checkpointsByAccount[curSlot];
        if (
          !curCp ||
          curCp.status === 'idle' ||
          curCp.status === 'interrupted' ||
          curCp.status === 'signed_out' ||
          accountSwitched
        ) {
          shouldTriggerRecovery = true;
        } else if (curCp.status === 'completed' && curCp.completedPassAt) {
          const ageMs = Date.now() - Date.parse(curCp.completedPassAt);
          if (ageMs >= INCREMENTAL_INTERVAL_MINUTES * 60_000) {
            shouldTriggerRecovery = true;
          }
        }
      }
    });

    if (accountSwitched && typeof oldTabToStop === 'number' && oldTabToStop !== sender?.tab?.id) {
      chrome.tabs.sendMessage(oldTabToStop, { type: 'RECOVERY_ABORT_ACCOUNT_SWITCH' }).catch(() => {});
    }

    if (shouldTriggerRecovery && (!isHistoryTab || accountSwitched)) {
      void orchestrateRecovery({
        trigger: accountSwitched ? 'account_switch' : 'session_detected',
        bypassCooldown: accountSwitched,
      });
    }
  }

  async function handleRecoveryCheckpointMessage(msg) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const incomingStatus = msg.status || 'running';
    const incomingAcct = (msg.accountKey || '').trim();
    let shouldCloseOwnedTab = false;
    let shouldScheduleIncremental = false;
    let shouldScheduleRetry = false;
    let retryDelayMinutes = 1;

    await updateCoordinator((coord) => {
      const effectiveAcct = incomingAcct || coord.activeAccountKey || '';
      if (incomingAcct && !coord.activeAccountKey) coord.activeAccountKey = incomingAcct;
      const sk = getAcctSlotKey(effectiveAcct);
      const cp = coord.checkpointsByAccount[sk]
        ? { ...createEmptyCheckpoint(effectiveAcct), ...coord.checkpointsByAccount[sk] }
        : createEmptyCheckpoint(effectiveAcct, msg.mode || 'full');

      if (msg.runId) cp.runId = msg.runId;
      if (msg.mode) cp.mode = msg.mode;
      if (typeof msg.discoveredCount === 'number' && msg.discoveredCount >= cp.discoveredCount) {
        cp.discoveredCount = msg.discoveredCount;
      }
      if (msg.stats && typeof msg.stats === 'object') {
        cp.uniqueVideos = Math.max(cp.uniqueVideos || 0, Number(msg.stats.uniqueVideos || 0));
        cp.repeatedViews = Math.max(cp.repeatedViews || 0, Number(msg.stats.repeatedViews || 0));
        cp.deletedCount = Math.max(cp.deletedCount || 0, Number(msg.stats.deleted || 0));
        cp.privateCount = Math.max(cp.privateCount || 0, Number(msg.stats.privateCount || 0));
        cp.unavailableCount = Math.max(cp.unavailableCount || 0, Number(msg.stats.unavailable || 0));
      }
      if (typeof msg.scrollCount === 'number') cp.scrollCount = Math.max(cp.scrollCount || 0, msg.scrollCount);
      if (typeof msg.lastScrollY === 'number') cp.lastScrollY = msg.lastScrollY;
      if (msg.lastEventKey) cp.lastEventKey = msg.lastEventKey;
      if (msg.lastDateLabel) cp.lastDateLabel = msg.lastDateLabel;
      if (msg.oldestWatchedAt) cp.oldestWatchedAt = msg.oldestWatchedAt;
      if (msg.newestWatchedAt) cp.newestWatchedAt = msg.newestWatchedAt;
      if (Array.isArray(msg.recentBoundaryKeys) && msg.recentBoundaryKeys.length > 0) {
        cp.recentBoundaryKeys = mergeBoundaryKeys(cp.recentBoundaryKeys, msg.recentBoundaryKeys);
      }

      cp.lastCheckpoint =
        msg.lastCheckpoint ||
        `scroll:${cp.scrollCount || 0}${cp.lastDateLabel ? ` • ${cp.lastDateLabel}` : ''}`;
      cp.lastCheckpointAt = nowIso;
      cp.updatedAt = nowIso;
      if (!cp.startedAt) cp.startedAt = nowIso;
      coord.lastHeartbeatAt = nowMs;

      if (incomingStatus === 'completed') {
        const cov = msg.coverageStatus || 'accessible_complete';
        cp.coverageStatus = cov;
        if (cov === 'accessible_complete') {
          cp.status = 'completed';
          cp.completedAt = nowIso;
          cp.completedPassAt = nowIso;
          cp.lastError = null;
          cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_COMPLETE;
          coord.consecutiveFailures = 0;
          coord.backoffMs = 0;
          coord.nextRetryAt = 0;
          shouldCloseOwnedTab = true;
          shouldScheduleIncremental = true;
        } else if (cov === 'empty') {
          cp.status = 'empty';
          cp.completedAt = nowIso;
          cp.completedPassAt = nowIso;
          cp.lastError = null;
          cp.youtubeLimitNote = 'Signed in, but YouTube History currently reports no accessible entries.';
          coord.consecutiveFailures = 0;
          coord.nextRetryAt = 0;
          shouldCloseOwnedTab = true;
          shouldScheduleIncremental = true;
        } else if (cov === 'history_paused') {
          cp.status = 'history_paused';
          cp.lastError = YOUTUBE_LIMIT_NOTE_PAUSED;
          cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PAUSED;
          shouldCloseOwnedTab = true;
          shouldScheduleIncremental = true;
        } else if (cov === 'rate_limited') {
          cp.status = 'rate_limited';
          cp.lastError = msg.error || YOUTUBE_LIMIT_NOTE_RATE_LIMITED;
          cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_RATE_LIMITED;
          coord.consecutiveFailures = Number(coord.consecutiveFailures || 0) + 1;
          const waitMs = Math.min(MAX_BACKOFF_MS, RATE_LIMIT_BASE_MS * Math.pow(2, Math.min(2, coord.consecutiveFailures - 1)));
          coord.backoffMs = waitMs;
          coord.nextRetryAt = nowMs + waitMs;
          shouldCloseOwnedTab = true;
          shouldScheduleRetry = true;
          retryDelayMinutes = Math.ceil(waitMs / 60_000);
        } else {
          // Partial / incomplete stop!
          cp.status = 'interrupted';
          cp.coverageStatus = 'partial';
          cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PARTIAL;
          if (msg.error) cp.lastError = msg.error;
          coord.consecutiveFailures = Number(coord.consecutiveFailures || 0) + 1;
          const waitMs = Math.min(MAX_BACKOFF_MS, ERROR_BACKOFF_BASE_MS * Math.pow(2, Math.min(5, coord.consecutiveFailures - 1)));
          coord.backoffMs = waitMs;
          coord.nextRetryAt = nowMs + waitMs;
          shouldScheduleRetry = true;
          retryDelayMinutes = Math.max(1, Math.ceil(waitMs / 60_000));
        }
      } else if (incomingStatus === 'history_paused') {
        cp.status = 'history_paused';
        cp.coverageStatus = 'history_paused';
        cp.lastError = YOUTUBE_LIMIT_NOTE_PAUSED;
        cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PAUSED;
        shouldCloseOwnedTab = true;
        shouldScheduleIncremental = true;
      } else if (incomingStatus === 'rate_limited') {
        cp.status = 'rate_limited';
        cp.coverageStatus = 'rate_limited';
        cp.lastError = msg.error || YOUTUBE_LIMIT_NOTE_RATE_LIMITED;
        cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_RATE_LIMITED;
        coord.consecutiveFailures = Number(coord.consecutiveFailures || 0) + 1;
        const waitMs = Math.min(MAX_BACKOFF_MS, RATE_LIMIT_BASE_MS * Math.pow(2, Math.min(2, coord.consecutiveFailures - 1)));
        coord.nextRetryAt = nowMs + waitMs;
        shouldCloseOwnedTab = true;
        shouldScheduleRetry = true;
        retryDelayMinutes = Math.ceil(waitMs / 60_000);
      } else if (incomingStatus === 'signed_out') {
        cp.status = 'signed_out';
        cp.coverageStatus = cp.discoveredCount > 0 ? 'partial' : 'signed_out';
        cp.lastError = msg.error || 'Signed out of YouTube. Sign in to resume automatic recovery.';
        coord.signedIn = false;
        coord.accountState = 'signed_out';
        coord.nextRetryAt = nowMs + SIGNED_OUT_RETRY_MS;
        shouldCloseOwnedTab = true;
      } else if (incomingStatus === 'paused' || incomingStatus === 'stopped') {
        cp.status = 'paused';
        cp.coverageStatus = cp.coverageStatus === 'accessible_complete' ? 'accessible_complete' : 'partial';
        cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PARTIAL;
      } else if (incomingStatus === 'interrupted') {
        cp.status = 'interrupted';
        cp.coverageStatus = 'partial';
        cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PARTIAL;
        if (msg.error) cp.lastError = msg.error;
      } else if (incomingStatus === 'error') {
        cp.status = 'error';
        cp.coverageStatus = 'error';
        cp.lastError = msg.error || 'Unexpected error during automated YouTube history recovery.';
        coord.consecutiveFailures = Number(coord.consecutiveFailures || 0) + 1;
        const exp = Math.min(5, Math.max(0, coord.consecutiveFailures - 1));
        const waitMs = Math.min(
          MAX_BACKOFF_MS,
          coord.consecutiveFailures >= MAX_RETRIES_BEFORE_LONG_COOLDOWN ? RATE_LIMIT_BASE_MS : ERROR_BACKOFF_BASE_MS * Math.pow(2, exp),
        );
        coord.nextRetryAt = nowMs + waitMs;
        shouldScheduleRetry = coord.consecutiveFailures < MAX_CONSECUTIVE_FAILURES;
        retryDelayMinutes = Math.max(1, Math.ceil(waitMs / 60_000));
      } else {
        cp.status = 'running';
        cp.coverageStatus = cp.coverageStatus === 'accessible_complete' ? 'accessible_complete' : 'partial';
        cp.lastError = null;
        cp.youtubeLimitNote = YOUTUBE_LIMIT_NOTE_PARTIAL;
        coord.signedIn = true;
        coord.accountState = 'signed_in';
      }

      coord.checkpointsByAccount[sk] = cp;
    });

    if (shouldCloseOwnedTab) {
      await flushQueueToTubePlusTabs();
      await maybeCloseOwnedRecoveryTab('done');
    }
    if (shouldScheduleIncremental) {
      chrome.alarms.clear(ALARM_WATCHDOG).catch(() => {});
      scheduleIncrementalAlarm();
    } else if (shouldScheduleRetry) {
      scheduleWatchdogAlarm(retryDelayMinutes);
    }
  }

  async function setAuthorization(authorized, source = 'popup') {
    await setStored({ [BACKFILL_PAUSE_KEY]: !authorized });
    await updateCoordinator((coord) => {
      coord.authorized = Boolean(authorized);
      coord.authorizedAt = authorized ? new Date().toISOString() : null;
      coord.authorizedBy = authorized ? source : null;
      coord.userPaused = !authorized;
      coord.nextRetryAt = 0;
      coord.consecutiveFailures = 0;
      coord.backoffMs = 0;
    });
    if (authorized) {
      scheduleWatchdogAlarm(1);
      scheduleIncrementalAlarm();
      return orchestrateRecovery({ trigger: 'authorized', bypassCooldown: true });
    } else {
      chrome.alarms.clear(ALARM_WATCHDOG).catch(() => {});
      chrome.alarms.clear(ALARM_INCREMENTAL).catch(() => {});
      const coord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
      if (typeof coord.recoveryTabId === 'number') {
        chrome.tabs.sendMessage(coord.recoveryTabId, { type: 'RECOVERY_PAUSE' }).catch(() => {});
      }
      await maybeCloseOwnedRecoveryTab('revoke');
      return { ok: true, revoked: true };
    }
  }

  async function setUserPaused(paused) {
    await setStored({ [BACKFILL_PAUSE_KEY]: Boolean(paused) });
    const { coord } = await updateCoordinator((c) => {
      c.userPaused = Boolean(paused);
      if (!paused) {
        c.nextRetryAt = 0;
        c.consecutiveFailures = 0;
      }
      const sk = getAcctSlotKey(c.activeAccountKey);
      if (paused && c.checkpointsByAccount[sk]?.status === 'running') {
        c.checkpointsByAccount[sk] = {
          ...c.checkpointsByAccount[sk],
          status: 'paused',
          updatedAt: new Date().toISOString(),
        };
      }
    });
    if (paused) {
      chrome.alarms.clear(ALARM_WATCHDOG).catch(() => {});
      if (typeof coord.recoveryTabId === 'number') {
        chrome.tabs.sendMessage(coord.recoveryTabId, { type: 'RECOVERY_PAUSE' }).catch(() => {});
      }
      return { ok: true, paused: true };
    }
    return orchestrateRecovery({ trigger: 'manual_resume', bypassCooldown: true });
  }

  // ---------------------------------------------------------------------------
  // Top-level synchronous MV3 event listeners
  // ---------------------------------------------------------------------------

  chrome.runtime.onInstalled.addListener(() => {
    void (async () => {
      await persistAndBroadcastStatus();
      scheduleFlushAlarm(0.5);
      const coord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
      if (coord.authorized && !coord.userPaused) {
        scheduleWatchdogAlarm(1);
        void orchestrateRecovery({ trigger: 'installed' });
      }
    })();
  });

  chrome.runtime.onStartup.addListener(() => {
    void (async () => {
      await flushQueueToTubePlusTabs();
      scheduleFlushAlarm(0.5);
      const coord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
      if (coord.authorized && !coord.userPaused) {
        scheduleWatchdogAlarm(1);
        void orchestrateRecovery({ trigger: 'startup' });
      }
    })();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || !alarm.name) return;
    if (alarm.name === ALARM_FLUSH) {
      void flushQueueToTubePlusTabs();
    } else if (alarm.name === ALARM_WATCHDOG) {
      void orchestrateRecovery({ trigger: 'watchdog' });
    } else if (alarm.name === ALARM_INCREMENTAL) {
      void orchestrateRecovery({ trigger: 'incremental', preferIncremental: true });
    }
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete' || !tab?.url) return;

    if (isTubePlusUrl(tab.url)) {
      void flushQueueToTubePlusTabs();
      return;
    }

    if (isGoogleSignInUrl(tab.url)) {
      void (async () => {
        const coord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
        if (coord.recoveryTabId === tabId) {
          await handleDetectedSignOut('redirected_to_login');
        }
      })();
      return;
    }

    if (isYouTubeHistoryUrl(tab.url)) {
      void (async () => {
        const coord = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
        if (!coord.authorized || coord.userPaused) return;
        const cp = getActiveCheckpoint(coord);
        const mode =
          cp && cp.status === 'completed' && cp.coverageStatus === 'accessible_complete' ? 'incremental' : 'full';
        const isTargetTab = coord.recoveryTabId === tabId || coord.recoveryTabId === null;
        if (isTargetTab) {
          if (coord.recoveryTabId === null) {
            await updateCoordinator((c) => {
              c.recoveryTabId = tabId;
              c.tabOwnedByExtension = false;
            });
          }
          await sendStartToHistoryTab(tabId, {
            runId: cp?.runId,
            mode,
            accountKey: coord.activeAccountKey || '',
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
          });
        }
      })();
      return;
    }

    if (isYouTubeUrl(tab.url)) {
      // Ensure content script is present on already-open YouTube tabs for live watch capture & session detection
      void ensureContentScriptOnTab(tabId);
    }
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void (async () => {
      const res = await getStored([COORDINATOR_KEY]);
      const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
      if (coord.recoveryTabId !== tabId) return;

      await updateCoordinator((c) => {
        const wasOwned = c.tabOwnedByExtension;
        c.recoveryTabId = null;
        c.tabOwnedByExtension = false;
        const sk = getAcctSlotKey(c.activeAccountKey);
        const cp = c.checkpointsByAccount[sk];
        if (cp && (cp.status === 'running' || cp.status === 'starting')) {
          c.checkpointsByAccount[sk] = {
            ...cp,
            status: 'interrupted',
            coverageStatus: 'partial',
            youtubeLimitNote: YOUTUBE_LIMIT_NOTE_PARTIAL,
            lastError: wasOwned
              ? 'Recovery tab was closed before completion. Will resume automatically from the saved checkpoint.'
              : 'History tab was closed before completion. Will resume automatically from the saved checkpoint.',
            updatedAt: new Date().toISOString(),
          };
          // Respectful cooldown before reopening so we never annoy the user
          c.nextRetryAt = Date.now() + TAB_USER_CLOSED_COOLDOWN_MS;
        }
      });
      const updated = normalizeCoordinator((await getStored([COORDINATOR_KEY]))[COORDINATOR_KEY]);
      if (updated.authorized && !updated.userPaused) {
        scheduleWatchdogAlarm(Math.ceil(TAB_USER_CLOSED_COOLDOWN_MS / 60_000));
      }
    })();
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'YT_AUTO_EVENTS') {
      void enqueueEvents(msg.entries || [], {
        runId: msg.runId,
        surface: msg.surface,
        accountKey: msg.accountKey,
        signedIn: msg.signedIn,
        backfillStatus: msg.backfillStatus,
        discoveredTotal: msg.discoveredTotal,
      }).then((out) => sendResponse({ ok: true, ...out }));
      return true;
    }

    if (msg.type === 'YT_ACCOUNT_STATUS') {
      void handleAccountStatusMessage(msg, sender).then(async () => {
        const st = (await getStored([STATUS_KEY]))[STATUS_KEY] || null;
        sendResponse({ ok: true, status: st });
      });
      return true;
    }

    if (msg.type === 'YT_RECOVERY_CHECKPOINT') {
      void handleRecoveryCheckpointMessage(msg).then(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === 'TUBEPLUS_BRIDGE_READY') {
      void (async () => {
        const res = await getStored([STATUS_KEY, QUEUE_KEY, COORDINATOR_KEY]);
        const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
        const queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
        const status = buildStatusSnapshot(coord, res[STATUS_KEY] || {}, queue.length);
        await setStored({ [STATUS_KEY]: status });
        sendResponse({ ok: true, version: EXT_VERSION, status });
        if (queue.length > 0) {
          void flushQueueToTubePlusTabs();
        }
        if (coord.authorized && !coord.userPaused) {
          void orchestrateRecovery({ trigger: 'bridge_ready' });
        }
      })();
      return true;
    }

    if (msg.type === 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY') {
      const source = msg.source === 'tubeplus_ui' ? 'tubeplus_ui' : 'popup';
      void setAuthorization(true, source).then((out) => sendResponse({ ok: true, ...out }));
      return true;
    }

    if (msg.type === 'TUBEPLUS_REVOKE_AUTO_RECOVERY') {
      void setAuthorization(false, 'user').then((out) => sendResponse({ ok: true, ...out }));
      return true;
    }

    if (msg.type === 'TUBEPLUS_PAUSE_AUTO_RECOVERY') {
      void setUserPaused(true).then((out) => sendResponse({ ok: true, ...out }));
      return true;
    }

    if (msg.type === 'TUBEPLUS_RESUME_AUTO_RECOVERY') {
      const forceFull = Boolean(msg.forceFull);
      void (async () => {
        await setStored({ [BACKFILL_PAUSE_KEY]: false });
        await updateCoordinator((c) => {
          c.authorized = true;
          if (!c.authorizedAt) c.authorizedAt = new Date().toISOString();
          c.userPaused = false;
          c.nextRetryAt = 0;
          c.consecutiveFailures = 0;
        });
        const out = await orchestrateRecovery({ trigger: 'manual_resume', bypassCooldown: true, forceFull });
        sendResponse({ ok: true, ...out });
      })();
      return true;
    }

    if (msg.type === 'TUBEPLUS_TRIGGER_FLUSH') {
      void flushQueueToTubePlusTabs().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (msg.type === 'TUBEPLUS_GET_STATUS') {
      void (async () => {
        const res = await getStored([STATUS_KEY, QUEUE_KEY, STATE_KEY, COORDINATOR_KEY]);
        const coord = normalizeCoordinator(res[COORDINATOR_KEY]);
        const queueLen = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY].length : 0;
        const status = buildStatusSnapshot(coord, res[STATUS_KEY] || {}, queueLen);
        sendResponse({
          ok: true,
          version: EXT_VERSION,
          status,
          queuedEvents: queueLen,
          state: res[STATE_KEY] || null,
          coordinator: {
            authorized: coord.authorized,
            userPaused: coord.userPaused,
            activeAccountKey: coord.activeAccountKey,
            recoveryTabId: coord.recoveryTabId,
            checkpoint: getActiveCheckpoint(coord),
          },
        });
      })();
      return true;
    }
  });
})();
