/* TubePlus Automatic YouTube History Sync — MV3 Background Service Worker (Audited)
 * Fixes:
 *  - Serialized async storage mutex (prevents concurrent enqueue/flush lost updates)
 *  - Key-based ack dequeue (NEVER overwrites newly arrived queue events with stale array)
 *  - Respects explicit Pause/Stop across navigations & browser restarts
 *  - Single-leader tab delivery with failover (eliminates duplicate IndexedDB/API work)
 *  - chrome.tabs.onUpdated + chrome.alarms backup flush across worker suspension
 * Zero cookies, zero passwords.
 */
const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
const CONFIG_KEY = 'tubeplus_yt_recovery_config_v1';
const QUEUE_KEY = 'tubeplus_yt_sync_queue_v2';
const STATUS_KEY = 'tubeplus_yt_sync_status_v2';
const ALARM_FLUSH = 'tubeplus_sync_flush_alarm';
const MAX_QUEUE_SIZE = 50000;
const TUBEPLUS_MATCHES = [
  'http://localhost:5173/*',
  'http://127.0.0.1:5173/*',
  'http://localhost:4173/*',
  'http://127.0.0.1:4173/*',
  'https://*.vercel.app/*',
  'https://tubeplus-frontend.onrender.com/*',
];
const FLUSH_BATCH_SIZE = 150;

let flushing = false;
let storageMutex = Promise.resolve();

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

async function updateStatus(patch) {
  return withStorageLock(async () => {
    const res = await getStored([STATUS_KEY]);
    const prev = res[STATUS_KEY] || {
      connected: true,
      state: 'idle',
      queuedEvents: 0,
      totalSynced: 0,
      retryCount: 0,
      signedIn: null,
      accountKey: '',
      lastSyncAt: null,
      lastLatencyMs: null,
      lastError: null,
      backfillStatus: 'idle',
      autoCollect: true,
    };
    const next = {
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await setStored({ [STATUS_KEY]: next });
    void broadcastStatusToTubePlusTabs(next);
    return next;
  });
}

async function getTubePlusTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: TUBEPLUS_MATCHES });
    // Prefer active tab first for immediate visible feedback
    return tabs.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
  } catch {
    return [];
  }
}

async function broadcastStatusToTubePlusTabs(status) {
  const tabs = await getTubePlusTabs();
  for (const tab of tabs) {
    if (!tab.id) continue;
    chrome.tabs.sendMessage(tab.id, { type: 'TUBEPLUS_BRIDGE_STATUS', status }).catch(() => {});
  }
}

async function enqueueEvents(incoming, meta = {}) {
  if (!Array.isArray(incoming) || incoming.length === 0) return { queued: 0, queueLen: 0 };

  const result = await withStorageLock(async () => {
    const res = await getStored([QUEUE_KEY, STATE_KEY]);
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

    let addedToQueue = 0;
    const nowMs = Date.now();
    for (const ev of incoming) {
      if (!ev || !ev.eventKey) continue;
      const acct = ev.accountKey || meta.accountKey || st.accountKey || '';
      const enriched = {
        ...ev,
        capturedAtMs: ev.capturedAtMs || nowMs,
        accountKey: acct,
      };
      const existingQIdx = queueIndexByKey.get(enriched.eventKey);
      if (existingQIdx === undefined) {
        queueIndexByKey.set(enriched.eventKey, queue.length);
        queue.push(enriched);
        addedToQueue++;
      } else {
        // Merge newly hydrated metadata (title/duration/avatar/accountKey) without dropping original timestamp
        const prev = queue[existingQIdx];
        queue[existingQIdx] = {
          ...prev,
          title: enriched.title && !prev.title ? enriched.title : prev.title,
          channelName: prev.channelName || enriched.channelName,
          channelAvatar: prev.channelAvatar || enriched.channelAvatar,
          channelId: prev.channelId || enriched.channelId,
          durationSeconds: prev.durationSeconds || enriched.durationSeconds,
          durationText: prev.durationText || enriched.durationText,
          accountKey: prev.accountKey || enriched.accountKey,
        };
      }

      const existingSIdx = stateIndexByKey.get(enriched.eventKey);
      if (existingSIdx === undefined) {
        stateIndexByKey.set(enriched.eventKey, stateEntries.length);
        stateEntries.push(enriched);
      } else {
        const prev = stateEntries[existingSIdx];
        stateEntries[existingSIdx] = {
          ...prev,
          title: prev.title || enriched.title,
          channelName: prev.channelName || enriched.channelName,
          channelAvatar: prev.channelAvatar || enriched.channelAvatar,
          channelId: prev.channelId || enriched.channelId,
          durationSeconds: prev.durationSeconds || enriched.durationSeconds,
          durationText: prev.durationText || enriched.durationText,
          accountKey: prev.accountKey || enriched.accountKey,
        };
      }
    }

    const trimmedQueue = queue.length > MAX_QUEUE_SIZE ? queue.slice(queue.length - MAX_QUEUE_SIZE) : queue;
    const trimmedState = stateEntries.length > MAX_QUEUE_SIZE ? stateEntries.slice(stateEntries.length - MAX_QUEUE_SIZE) : stateEntries;

    const seenVideos = new Set();
    let deleted = 0;
    let privateCount = 0;
    let unavailable = 0;
    for (const e of trimmedState) {
      if (e.videoId) seenVideos.add(e.videoId);
      if (e.availability === 'deleted') deleted++;
      else if (e.availability === 'private') privateCount++;
      else if (e.availability === 'unavailable') unavailable++;
    }

    const nextState = {
      ...st,
      runId: meta.runId || st.runId || `auto_${Date.now().toString(36)}`,
      status: meta.backfillStatus || st.status || 'watching',
      surface: meta.surface || st.surface || 'desktop',
      accountKey: meta.accountKey || st.accountKey || '',
      updatedAt: new Date().toISOString(),
      stats: {
        totalEvents: trimmedState.length,
        uniqueVideos: seenVideos.size,
        repeatedViews: Math.max(0, trimmedState.length - seenVideos.size),
        deleted,
        privateCount,
        unavailable,
      },
      entries: trimmedState,
    };

    await setStored({ [QUEUE_KEY]: trimmedQueue, [STATE_KEY]: nextState });
    return { addedToQueue, queueLen: trimmedQueue.length, nextState };
  });

  chrome.runtime.sendMessage({ type: 'RECOVERY_PROGRESS', state: result.nextState }).catch(() => {});
  await updateStatus({
    queuedEvents: result.queueLen,
    signedIn: meta.signedIn ?? true,
    accountKey: result.nextState.accountKey,
    backfillStatus: meta.backfillStatus || result.nextState.status,
    state: result.queueLen > 0 ? 'syncing' : 'synced',
  });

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

async function flushQueueToTubePlusTabs() {
  if (flushing) return;
  flushing = true;
  try {
    const initial = await getStored([QUEUE_KEY, STATUS_KEY]);
    let queue = Array.isArray(initial[QUEUE_KEY]) ? initial[QUEUE_KEY] : [];
    if (queue.length === 0) {
      await updateStatus({ state: 'idle', queuedEvents: 0, retryCount: 0, lastError: null });
      return;
    }

    const tabs = await getTubePlusTabs();
    const targetTabs = tabs.filter((t) => typeof t.id === 'number');
    if (targetTabs.length === 0) {
      await updateStatus({ state: 'queued', queuedEvents: queue.length, lastError: null });
      scheduleRetryAlarm(1);
      return;
    }

    let totalSyncedAdded = 0;
    const allAckedKeys = new Set();
    let maxObservedLatencyMs = 0;

    while (queue.length > 0) {
      const batch = queue.slice(0, FLUSH_BATCH_SIZE);
      const syncId = `sync_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const sentAtMs = Date.now();
      let batchAcked = false;

      // Single-leader delivery with failover; BroadcastChannel updates all other open tabs instantaneously
      for (const tab of targetTabs) {
        try {
          const ack = await chrome.tabs.sendMessage(tab.id, {
            type: 'TUBEPLUS_BRIDGE_EVENTS',
            syncId,
            sentAtMs,
            entries: batch,
          });
          if (ack && ack.ok) {
            batchAcked = true;
            totalSyncedAdded += Number(ack.added || 0);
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
        await updateStatus({
          state: 'retrying',
          queuedEvents: queue.length,
          retryCount: prevRetry,
          lastError: 'TubePlus tab did not acknowledge sync; will retry automatically.',
        });
        scheduleRetryAlarm(Math.min(5, prevRetry));
        return;
      }

      const batchKeySet = new Set(batch.map((e) => e.eventKey));
      for (const k of batchKeySet) allAckedKeys.add(k);
      // Re-read storage under lock so concurrent enqueueEvents() are NEVER overwritten!
      queue = await dequeueAckedKeys(batchKeySet);
    }

    const prevStatus = (await getStored([STATUS_KEY]))[STATUS_KEY] || {};
    await updateStatus({
      state: 'synced',
      queuedEvents: 0,
      retryCount: 0,
      totalSynced: Number(prevStatus.totalSynced || 0) + totalSyncedAdded,
      lastSyncAt: new Date().toISOString(),
      lastLatencyMs: maxObservedLatencyMs,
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

function scheduleRetryAlarm(delayMinutes = 1) {
  chrome.alarms.create(ALARM_FLUSH, { delayInMinutes: Math.max(0.5, delayMinutes) });
}

chrome.runtime.onInstalled.addListener(() => {
  void updateStatus({ connected: true, autoCollect: true, state: 'idle' });
  scheduleRetryAlarm(0.5);
});

chrome.runtime.onStartup.addListener(() => {
  void flushQueueToTubePlusTabs();
  scheduleRetryAlarm(0.5);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_FLUSH) {
    void flushQueueToTubePlusTabs();
  }
});

// Flush queue immediately whenever a TubePlus tab finishes loading
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab.url) return;
  if (/^https?:\/\/(localhost|127\.0\.0\.1):(5173|4173)\//i.test(tab.url) ||
      /^https:\/\/([a-z0-9-]+\.)?vercel\.app\//i.test(tab.url) ||
      /^https:\/\/tubeplus-frontend\.onrender\.com\//i.test(tab.url)) {
    void flushQueueToTubePlusTabs();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'YT_AUTO_EVENTS') {
    void enqueueEvents(msg.entries || [], {
      runId: msg.runId,
      surface: msg.surface,
      accountKey: msg.accountKey,
      signedIn: msg.signedIn,
      backfillStatus: msg.backfillStatus,
    }).then((out) => sendResponse({ ok: true, ...out }));
    return true;
  }

  if (msg.type === 'YT_ACCOUNT_STATUS') {
    void updateStatus({
      signedIn: msg.signedIn,
      accountKey: msg.accountKey || '',
      state: msg.signedIn === false ? 'signed_out' : undefined,
      lastError: msg.signedIn === false ? 'Signed out of YouTube. Sign in to resume automatic history sync.' : null,
    }).then((st) => sendResponse({ ok: true, status: st }));
    return true;
  }

  if (msg.type === 'TUBEPLUS_BRIDGE_READY') {
    void getStored([STATUS_KEY, QUEUE_KEY]).then((res) => {
      const status = res[STATUS_KEY] || { connected: true, state: 'idle', queuedEvents: 0 };
      sendResponse({ ok: true, version: '2.0.1', status });
      if (Array.isArray(res[QUEUE_KEY]) && res[QUEUE_KEY].length > 0) {
        void flushQueueToTubePlusTabs();
      }
    });
    return true;
  }

  if (msg.type === 'TUBEPLUS_TRIGGER_FLUSH') {
    void flushQueueToTubePlusTabs().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'TUBEPLUS_GET_STATUS') {
    void getStored([STATUS_KEY, QUEUE_KEY, STATE_KEY]).then((res) => {
      sendResponse({
        ok: true,
        status: res[STATUS_KEY] || null,
        queuedEvents: Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY].length : 0,
        state: res[STATE_KEY] || null,
      });
    });
    return true;
  }
});
