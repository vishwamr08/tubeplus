/* TubePlus Automatic YouTube History Sync — MV3 Background Service Worker
 * Lifecycle-safe: persists all state, queues, checkpoints & retry timers in chrome.storage.local.
 * Does NOT access Google cookies or passwords.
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

async function getStored(keys) {
  return chrome.storage.local.get(keys);
}

async function setStored(obj) {
  return chrome.storage.local.set(obj);
}

async function updateStatus(patch) {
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
}

async function getTubePlusTabs() {
  try {
    return await chrome.tabs.query({ url: TUBEPLUS_MATCHES });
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
  const res = await getStored([QUEUE_KEY, STATE_KEY]);
  const queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
  const queueKeys = new Set(queue.map((e) => e.eventKey));

  const st = res[STATE_KEY] || { entries: [], scrollCount: 0, stats: {} };
  const stateEntries = Array.isArray(st.entries) ? st.entries : [];
  const stateKeys = new Set(stateEntries.map((e) => e.eventKey));

  let addedToQueue = 0;
  for (const ev of incoming) {
    if (!ev || !ev.eventKey) continue;
    const enriched = {
      ...ev,
      capturedAtMs: ev.capturedAtMs || Date.now(),
      accountKey: ev.accountKey || meta.accountKey || st.accountKey || '',
    };
    if (!queueKeys.has(enriched.eventKey)) {
      queueKeys.add(enriched.eventKey);
      queue.push(enriched);
      addedToQueue++;
    }
    if (!stateKeys.has(enriched.eventKey)) {
      stateKeys.add(enriched.eventKey);
      stateEntries.push(enriched);
    }
  }

  // Keep queue bounded without dropping newest events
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
  chrome.runtime.sendMessage({ type: 'RECOVERY_PROGRESS', state: nextState }).catch(() => {});

  await updateStatus({
    queuedEvents: trimmedQueue.length,
    signedIn: meta.signedIn ?? true,
    accountKey: nextState.accountKey,
    backfillStatus: meta.backfillStatus || nextState.status,
    state: trimmedQueue.length > 0 ? 'syncing' : 'synced',
  });

  if (addedToQueue > 0 || trimmedQueue.length > 0) {
    void flushQueueToTubePlusTabs();
  }
  return { queued: addedToQueue, queueLen: trimmedQueue.length };
}

async function flushQueueToTubePlusTabs() {
  if (flushing) return;
  flushing = true;
  try {
    const res = await getStored([QUEUE_KEY, STATUS_KEY]);
    let queue = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
    if (queue.length === 0) {
      await updateStatus({ state: 'idle', queuedEvents: 0, retryCount: 0, lastError: null });
      return;
    }

    const tabs = await getTubePlusTabs();
    const targetTabs = tabs.filter((t) => typeof t.id === 'number');
    if (targetTabs.length === 0) {
      // No open TubePlus tab: keep events queued and retry when a tab opens (via alarm backup)
      await updateStatus({ state: 'queued', queuedEvents: queue.length, lastError: null });
      scheduleRetryAlarm(1);
      return;
    }

    const startedAt = Date.now();
    let totalSyncedAdded = 0;
    let ackedKeys = new Set();

    while (queue.length > 0) {
      const batch = queue.slice(0, FLUSH_BATCH_SIZE);
      const syncId = `sync_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      let batchAcked = false;

      // Deliver to ALL open TubePlus tabs; first tab acking confirms IndexedDB persistence
      const results = await Promise.allSettled(
        targetTabs.map((t) =>
          chrome.tabs.sendMessage(t.id, {
            type: 'TUBEPLUS_BRIDGE_EVENTS',
            syncId,
            sentAtMs: Date.now(),
            entries: batch,
          }),
        ),
      );
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value?.ok) {
          batchAcked = true;
          totalSyncedAdded += Number(r.value.added || 0);
        }
      }
      if (!batchAcked) {
        const prevRetry = Number(res[STATUS_KEY]?.retryCount || 0) + 1;
        await updateStatus({
          state: 'retrying',
          queuedEvents: queue.length,
          retryCount: prevRetry,
          lastError: 'TubePlus tab did not acknowledge sync; will retry automatically.',
        });
        scheduleRetryAlarm(Math.min(5, prevRetry));
        return;
      }

      for (const e of batch) ackedKeys.add(e.eventKey);
      queue = queue.slice(batch.length);
      await setStored({ [QUEUE_KEY]: queue });
    }

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const prevStatus = (await getStored([STATUS_KEY]))[STATUS_KEY] || {};
    await updateStatus({
      state: 'synced',
      queuedEvents: 0,
      retryCount: 0,
      totalSynced: Number(prevStatus.totalSynced || 0) + totalSyncedAdded,
      lastSyncAt: new Date().toISOString(),
      lastLatencyMs: latencyMs,
      lastError: null,
    });
    chrome.alarms.clear(ALARM_FLUSH).catch(() => {});

    // Optional backend batch sync ONLY when explicitly configured by user
    void tryOptionalBackendSync(Array.from(ackedKeys));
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
  const entries = (st?.entries || []).filter((e) => recentKeys.includes(e.eventKey));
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
      // Optional backend sync failure never blocks local IndexedDB sync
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
      sendResponse({ ok: true, version: '2.0.0', status });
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
