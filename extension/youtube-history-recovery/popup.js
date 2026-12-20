const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
const CONFIG_KEY = 'tubeplus_yt_recovery_config_v1';
const SYNC_META_KEY = 'tubeplus_yt_recovery_sync_meta_v1';
const BATCH_SIZE = 200;

const $ = (id) => document.getElementById(id);
let currentState = null;
let syncInProgress = false;
let lastAutoSyncedSig = '';

function setMsg(text, isErr = false) {
  const el = $('msg');
  el.textContent = text || '';
  el.classList.toggle('err', Boolean(isErr));
}

function getSyncConfig() {
  const backendUrl = ($('backendUrl').value || '').trim().replace(/\/$/, '');
  const syncToken = ($('syncToken').value || '').trim();
  const autoSync = Boolean($('autoSyncToggle').checked);
  return { backendUrl, syncToken, autoSync };
}

function isSyncConfigured(cfg = getSyncConfig()) {
  return /^https?:\/\//i.test(cfg.backendUrl) && Boolean(cfg.syncToken);
}

async function saveConfig() {
  const cfg = getSyncConfig();
  await chrome.storage.local.set({ [CONFIG_KEY]: cfg });
  return cfg;
}

function stateSyncSignature(st) {
  if (!st || !st.entries?.length) return '';
  return `${st.runId || 'run'}::${st.entries.length}::${st.status || ''}::${st.updatedAt || ''}`;
}

function renderState(st) {
  currentState = st || null;
  const stats = st?.stats || { totalEvents: 0, uniqueVideos: 0, repeatedViews: 0, deleted: 0, privateCount: 0, unavailable: 0 };
  const isScanning = st?.status === 'scanning';
  const statusLabel = st?.status
    ? st.surface && isScanning
      ? `${st.status} (${st.surface})`
      : st.status
    : 'Idle';
  $('statusVal').textContent = statusLabel;
  $('eventsVal').textContent = String(stats.totalEvents || 0);
  $('uniqueVal').textContent = String(stats.uniqueVideos || 0);
  $('repeatedVal').textContent = String(stats.repeatedViews || 0);
  $('deletedVal').textContent = String(stats.deleted || 0);
  $('privateVal').textContent = String(stats.privateCount || 0);
  $('unavailVal').textContent = String(stats.unavailable || 0);
  $('scrollsVal').textContent = String(st?.scrollCount || 0);

  $('startBtn').disabled = isScanning;
  $('pauseBtn').disabled = !isScanning;
  $('stopBtn').disabled = !isScanning;
  $('exportBtn').disabled = !(st?.entries?.length > 0);
  $('copyJsonBtn').disabled = !(st?.entries?.length > 0);
  $('syncBtn').disabled = syncInProgress || !(st?.entries?.length > 0);

  if (st?.status === 'error' && st.error) {
    setMsg(st.error, true);
  }
}

async function getActiveYouTubeHistoryTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !tab.url) {
    throw new Error('No active browser tab found. Open https://www.youtube.com/feed/history and try again.');
  }
  let parsed;
  try {
    parsed = new URL(tab.url);
  } catch {
    throw new Error('Open https://www.youtube.com/feed/history or https://m.youtube.com/feed/history first.');
  }
  const host = parsed.hostname.toLowerCase();
  const isYouTubeHost = host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com';
  const isHistoryPath = /^\/feed\/history(?:\/|$)/i.test(parsed.pathname);
  if (!isYouTubeHost || !isHistoryPath) {
    throw new Error('Open https://www.youtube.com/feed/history (desktop) or https://m.youtube.com/feed/history (mobile) first.');
  }
  return tab;
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
}

async function sendTabMessage(type, payload = {}) {
  const tab = await getActiveYouTubeHistoryTab();
  await ensureContentScript(tab.id);
  return chrome.tabs.sendMessage(tab.id, { type, ...payload });
}

async function postWithRetry(url, token, body, maxAttempts = 4) {
  let lastErr;
  for (let i = 0; i < maxAttempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 600 * Math.pow(2, i - 1)));
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        throw new Error('TubePlus token rejected (401). Copy a fresh sync token from History.');
      }
      if (res.status >= 500 || res.status === 429) {
        throw new Error(`Server returned HTTP ${res.status}, retrying...`);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      return data;
    } catch (err) {
      lastErr = err;
      if (String(err?.message || '').includes('(401)')) throw err;
    }
  }
  throw lastErr || new Error('Request failed after retries.');
}

async function runBatchSync({ isAuto = false } = {}) {
  const entries = currentState?.entries || [];
  if (!entries.length || syncInProgress) return;
  const cfg = await saveConfig();
  if (!/^https?:\/\//i.test(cfg.backendUrl)) {
    if (!isAuto) setMsg('Enter a valid http(s) TubePlus backend URL.', true);
    return;
  }
  if (!cfg.syncToken) {
    if (!isAuto) setMsg('Paste your TubePlus Sync Token (from History) first.', true);
    return;
  }

  const sig = stateSyncSignature(currentState);
  syncInProgress = true;
  const prog = $('syncProgress');
  const bar = $('syncBar');
  prog.classList.remove('hidden');
  bar.style.width = '5%';
  $('syncBtn').disabled = true;
  setMsg(isAuto ? 'Extraction completed. Auto-syncing batches to TubePlus...' : 'Starting TubePlus sync...');

  try {
    const startRep = await postWithRetry(`${cfg.backendUrl}/api/user/history/recovery/start`, cfg.syncToken, {
      runId: currentState.runId,
      source: 'chrome_extension',
    });
    const runId = startRep.runId || currentState.runId;
    let latest = startRep;
    const totalBatches = Math.ceil(entries.length / BATCH_SIZE);

    for (let i = 0; i < totalBatches; i++) {
      const chunk = entries.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
      const isFinal = i === totalBatches - 1;
      latest = await postWithRetry(`${cfg.backendUrl}/api/user/history/recovery/batch`, cfg.syncToken, {
        runId,
        source: 'chrome_extension',
        batchIndex: i,
        resumeCursor: `batch:${i}`,
        isFinal,
        entries: chunk,
      });
      const pct = Math.round(((i + 1) / totalBatches) * 100);
      bar.style.width = `${pct}%`;
      setMsg(`Synced batch ${i + 1}/${totalBatches} (+${latest.newEventsAdded} added, ${latest.repeatedViewsKept} repeated kept)`);
    }

    lastAutoSyncedSig = sig;
    await chrome.storage.local.set({
      [SYNC_META_KEY]: { lastSyncedSig: sig, syncedAt: new Date().toISOString() },
    });
    setMsg(`Done! ${latest.totalStoredEvents} events (${latest.uniqueVideos} unique, ${latest.repeatedViewsKept} repeated kept, ${latest.duplicatesSkipped} duplicate events skipped).`);
  } catch (err) {
    setMsg(`Sync failed: ${err.message}`, true);
  } finally {
    syncInProgress = false;
    renderState(currentState);
  }
}

async function maybeAutoSync(st) {
  if (!st || st.status !== 'completed' || !st.entries?.length || syncInProgress) return;
  const cfg = getSyncConfig();
  if (!cfg.autoSync || !isSyncConfigured(cfg)) return;
  const sig = stateSyncSignature(st);
  if (!sig || sig === lastAutoSyncedSig) return;
  await runBatchSync({ isAuto: true });
}

async function init() {
  const stored = await chrome.storage.local.get([STATE_KEY, CONFIG_KEY, SYNC_META_KEY]);
  if (stored[CONFIG_KEY]) {
    if (stored[CONFIG_KEY].backendUrl) $('backendUrl').value = stored[CONFIG_KEY].backendUrl;
    if (stored[CONFIG_KEY].syncToken) $('syncToken').value = stored[CONFIG_KEY].syncToken;
    if (typeof stored[CONFIG_KEY].autoSync === 'boolean') {
      $('autoSyncToggle').checked = stored[CONFIG_KEY].autoSync;
    }
  }
  if (stored[SYNC_META_KEY]?.lastSyncedSig) {
    lastAutoSyncedSig = stored[SYNC_META_KEY].lastSyncedSig;
  }
  renderState(stored[STATE_KEY]);

  // Ask MV3 background service worker for live queue & sync latency status
  chrome.runtime.sendMessage({ type: 'TUBEPLUS_GET_STATUS' }, (res) => {
    if (chrome.runtime.lastError || !res?.status) return;
    const s = res.status;
    if (res.state) renderState(res.state);
    if (s.state === 'signed_out') {
      setMsg(s.lastError || 'Signed out of YouTube. Sign in to resume automatic sync.', true);
    } else if (res.queuedEvents > 0) {
      setMsg(`Auto-sync queued: ${res.queuedEvents} event(s) waiting for an open TubePlus tab.`);
    } else if (s.lastSyncAt) {
      const lat = typeof s.lastLatencyMs === 'number' ? ` (${s.lastLatencyMs}ms)` : '';
      setMsg(`Auto-synced at ${new Date(s.lastSyncAt).toLocaleTimeString()}${lat}.`);
    }
  });

  if (stored[STATE_KEY]?.status === 'completed') {
    void maybeAutoSync(stored[STATE_KEY]);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'RECOVERY_PROGRESS' && msg.state) {
      const prevStatus = currentState?.status;
      renderState(msg.state);
      if (prevStatus !== 'completed' && msg.state.status === 'completed') {
        void maybeAutoSync(msg.state);
      }
    }
  });

  ['backendUrl', 'syncToken', 'autoSyncToggle'].forEach((id) => {
    $(id).addEventListener('change', () => {
      void saveConfig();
    });
  });

  $('startBtn').addEventListener('click', async () => {
    try {
      setMsg('Starting YouTube Watch History recovery...');
      const res = await sendTabMessage('RECOVERY_START', { opts: { maxIdleScrolls: 10, scrollDelayMs: 1600 } });
      if (!res?.ok) throw new Error(res?.error || 'Could not start recovery.');
      const modeLabel = res.surface === 'mobile' ? 'mobile YouTube' : 'desktop YouTube';
      setMsg(`Scanning visible ${modeLabel} watch history and loading older entries...`);
    } catch (err) {
      setMsg(err.message, true);
    }
  });

  $('pauseBtn').addEventListener('click', async () => {
    try {
      await sendTabMessage('RECOVERY_PAUSE');
      setMsg('Paused. Click Start / Resume to continue from your saved checkpoint.');
    } catch (err) {
      setMsg(err.message, true);
    }
  });

  $('stopBtn').addEventListener('click', async () => {
    try {
      await sendTabMessage('RECOVERY_STOP');
      setMsg('Stopped. Captured events remain saved locally for export or sync.');
    } catch (err) {
      setMsg(err.message, true);
    }
  });

  $('exportBtn').addEventListener('click', () => {
    if (!currentState?.entries?.length) return;
    const payload = {
      source: 'chrome_extension',
      formatVersion: 1,
      runId: currentState.runId,
      exportedAt: new Date().toISOString(),
      stats: currentState.stats,
      entries: currentState.entries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tubeplus-watch-history-recovery-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg(`Exported ${currentState.entries.length} events locally.`);
  });

  $('copyJsonBtn').addEventListener('click', async () => {
    if (!currentState?.entries?.length) return;
    const payload = {
      source: 'chrome_extension',
      formatVersion: 1,
      runId: currentState.runId,
      exportedAt: new Date().toISOString(),
      stats: currentState.stats,
      entries: currentState.entries,
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload));
      setMsg(`Copied ${currentState.entries.length} events! Open TubePlus History → Paste / Import JSON.`);
    } catch {
      setMsg('Clipboard blocked — use Export Recovery JSON instead.', true);
    }
  });

  $('syncBtn').addEventListener('click', async () => {
    await runBatchSync({ isAuto: false });
  });

  $('clearBtn').addEventListener('click', async () => {
    await chrome.storage.local.remove([STATE_KEY, SYNC_META_KEY]);
    lastAutoSyncedSig = '';
    renderState(null);
    $('syncProgress').classList.add('hidden');
    $('syncBar').style.width = '0%';
    setMsg('Cleared local extension cache.');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  void init();
});
