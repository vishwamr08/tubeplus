const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
const CONFIG_KEY = 'tubeplus_yt_recovery_config_v1';
const SYNC_META_KEY = 'tubeplus_yt_recovery_sync_meta_v1';
const BATCH_SIZE = 200;

const $ = (id) => document.getElementById(id);
let currentState = null;
let currentStatus = null;
let syncInProgress = false;

function setMsg(text, isErr = false) {
  const el = $('msg');
  el.textContent = text || '';
  el.classList.toggle('err', Boolean(isErr));
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function getSyncConfig() {
  const backendUrl = ($('backendUrl').value || '').trim().replace(/\/$/, '');
  const syncToken = ($('syncToken').value || '').trim();
  const autoSync = Boolean($('autoSyncToggle').checked);
  return { backendUrl, syncToken, autoSync };
}

async function saveConfig() {
  const cfg = getSyncConfig();
  await chrome.storage.local.set({ [CONFIG_KEY]: cfg });
  return cfg;
}

function formatStateLabel(status) {
  if (!status) return 'Checking';
  if (!status.authorized) return 'Needs auth';
  if (status.userPaused) return 'Paused';
  switch (status.recoveryState || status.state) {
    case 'running':
    case 'starting':
    case 'recovering':
      return status.recoveryMode === 'incremental' ? 'Updating' : 'Recovering';
    case 'completed':
      return status.coverageStatus === 'accessible_complete' ? 'Accessible done' : 'Partial';
    case 'history_paused':
      return 'YT paused';
    case 'empty':
      return 'Empty';
    case 'signed_out':
      return 'Signed out';
    case 'rate_limited':
      return 'Rate limited';
    case 'interrupted':
    case 'resuming':
      return 'Resuming';
    case 'error':
      return 'Error';
    default:
      return status.state === 'syncing' ? 'Syncing' : 'Active';
  }
}

function renderStatus(status, queuedOverride) {
  currentStatus = status || null;
  if (!status) return;

  const badge = $('stateBadge');
  badge.textContent = formatStateLabel(status);
  badge.className = 'badge';
  if (!status.authorized) badge.classList.add('warn');
  else if (status.recoveryState === 'error' || status.recoveryState === 'signed_out' || status.recoveryState === 'rate_limited') badge.classList.add('err');
  else if (status.recoveryState === 'completed' && status.coverageStatus === 'accessible_complete') badge.classList.add('ok');
  else if (status.recoveryState === 'running' || status.recoveryState === 'starting') badge.classList.add('live');

  $('authCard').classList.toggle('hidden', Boolean(status.authorized));
  $('pauseBtn').disabled = !status.authorized || Boolean(status.userPaused);
  $('resumeBtn').disabled = !status.authorized || (!status.userPaused && (status.recoveryState === 'running' || status.recoveryState === 'starting'));
  $('revokeBtn').disabled = !status.authorized;

  if (status.signedIn === true) {
    $('accountVal').textContent = status.accountKey ? `Signed in (${status.accountKey.slice(0, 11)})` : 'Signed in';
  } else if (status.signedIn === false) {
    $('accountVal').textContent = 'Signed out';
  } else {
    $('accountVal').textContent = 'Checking session…';
  }

  $('startedVal').textContent = status.recoveryStartedAt ? fmtDateTime(status.recoveryStartedAt) : 'Not started';
  $('discoveredVal').textContent = Number(status.discoveredCount || 0).toLocaleString();
  $('importedVal').textContent = Number(status.importedCount ?? status.totalSynced ?? 0).toLocaleString();
  $('dupVal').textContent = Number(status.duplicatesSkipped || 0).toLocaleString();
  $('queuedVal').textContent = String(queuedOverride ?? status.queuedEvents ?? 0);
  $('checkpointVal').textContent = status.lastCheckpoint
    ? `${status.lastCheckpoint}${status.lastCheckpointAt ? ` (${fmtTime(status.lastCheckpointAt)})` : ''}`
    : '—';
  $('scrollsLabel').textContent = `${Number(status.scrollCount || 0).toLocaleString()} scrolls`;

  const bar = $('recoveryBar');
  bar.className = 'bar';
  let progressLabel = 'Waiting for authorized YouTube session';
  if (!status.authorized) {
    bar.style.width = '0%';
    progressLabel = 'Awaiting one-time authorization';
  } else if (status.userPaused) {
    bar.style.width = status.discoveredCount > 0 ? '45%' : '0%';
    bar.classList.add('warn');
    progressLabel = 'Paused by user (checkpoint saved)';
  } else if (status.recoveryState === 'running' || status.recoveryState === 'starting') {
    bar.style.width = '60%';
    bar.classList.add('indeterminate');
    progressLabel =
      status.recoveryMode === 'incremental'
        ? 'Checking YouTube History for newer watches…'
        : 'Scanning accessible history (total unknown by YouTube)…';
  } else if (status.recoveryState === 'completed' && status.coverageStatus === 'accessible_complete') {
    bar.style.width = '100%';
    bar.classList.add('ok');
    progressLabel = status.recoveryCompletedAt
      ? `Accessible history reached at ${fmtTime(status.recoveryCompletedAt)}`
      : 'Accessible history reached';
  } else if (status.recoveryState === 'interrupted') {
    bar.style.width = '50%';
    bar.classList.add('warn');
    progressLabel = status.nextRetryAt
      ? `Partial — auto-resuming at ${fmtTime(status.nextRetryAt)}`
      : 'Partial — ready to resume from checkpoint';
  } else if (status.recoveryState === 'history_paused') {
    bar.style.width = '20%';
    bar.classList.add('warn');
    progressLabel = 'YouTube watch history is paused';
  } else if (status.recoveryState === 'rate_limited') {
    bar.style.width = '35%';
    bar.classList.add('err');
    progressLabel = status.nextRetryAt
      ? `Rate limited — retrying after ${fmtTime(status.nextRetryAt)}`
      : 'Rate limited — paused safely';
  } else if (status.recoveryState === 'signed_out') {
    bar.style.width = '0%';
    bar.classList.add('err');
    progressLabel = 'Signed out of YouTube';
  } else if (status.recoveryState === 'empty') {
    bar.style.width = '100%';
    progressLabel = 'No accessible history entries returned';
  } else if (status.recoveryState === 'error') {
    bar.style.width = '25%';
    bar.classList.add('err');
    progressLabel = 'Recovery error — retry scheduled';
  }
  $('progressLabel').textContent = progressLabel;

  const limitEl = $('limitNote');
  if (status.youtubeLimitNote) {
    limitEl.textContent = status.youtubeLimitNote;
    limitEl.classList.remove('hidden');
  } else {
    limitEl.classList.add('hidden');
  }

  if (status.lastError) {
    setMsg(status.lastError, true);
  } else if (status.lastSyncAt) {
    const lat = typeof status.lastLatencyMs === 'number' ? ` (${status.lastLatencyMs}ms)` : '';
    setMsg(`Last IndexedDB sync at ${fmtTime(status.lastSyncAt)}${lat}.`);
  } else {
    setMsg('');
  }
}

function renderState(st) {
  currentState = st || null;
  const hasEntries = Boolean(st?.entries?.length > 0);
  $('exportBtn').disabled = !hasEntries;
  $('copyJsonBtn').disabled = !hasEntries;
  $('syncBtn').disabled = syncInProgress || !hasEntries;
}

function refreshStatus() {
  chrome.runtime.sendMessage({ type: 'TUBEPLUS_GET_STATUS' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    if (res.state) renderState(res.state);
    if (res.status) renderStatus(res.status, res.queuedEvents);
  });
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
      if (res.status === 401) throw new Error('TubePlus token rejected (401).');
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    } catch (err) {
      lastErr = err;
      if (String(err?.message || '').includes('(401)')) throw err;
    }
  }
  throw lastErr || new Error('Request failed after retries.');
}

async function runManualBackendSync() {
  const entries = currentState?.entries || [];
  if (!entries.length || syncInProgress) return;
  const cfg = await saveConfig();
  if (!/^https?:\/\//i.test(cfg.backendUrl) || !cfg.syncToken) {
    setMsg('Enter a valid backend URL and sync token first.', true);
    return;
  }
  syncInProgress = true;
  $('syncBtn').disabled = true;
  try {
    const startRep = await postWithRetry(`${cfg.backendUrl}/api/user/history/recovery/start`, cfg.syncToken, {
      runId: currentState.runId,
      source: 'chrome_extension',
    });
    const runId = startRep.runId || currentState.runId;
    const totalBatches = Math.ceil(entries.length / BATCH_SIZE);
    let latest = startRep;
    for (let i = 0; i < totalBatches; i++) {
      latest = await postWithRetry(`${cfg.backendUrl}/api/user/history/recovery/batch`, cfg.syncToken, {
        runId,
        source: 'chrome_extension',
        batchIndex: i,
        resumeCursor: `batch:${i}`,
        isFinal: i === totalBatches - 1,
        entries: entries.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE),
      });
    }
    setMsg(`Mirrored ${latest.totalStoredEvents} events to backend.`);
  } catch (err) {
    setMsg(`Backend sync failed: ${err.message}`, true);
  } finally {
    syncInProgress = false;
    renderState(currentState);
  }
}

async function init() {
  const stored = await chrome.storage.local.get([STATE_KEY, CONFIG_KEY]);
  if (stored[CONFIG_KEY]) {
    if (stored[CONFIG_KEY].backendUrl) $('backendUrl').value = stored[CONFIG_KEY].backendUrl;
    if (stored[CONFIG_KEY].syncToken) $('syncToken').value = stored[CONFIG_KEY].syncToken;
    if (typeof stored[CONFIG_KEY].autoSync === 'boolean') $('autoSyncToggle').checked = stored[CONFIG_KEY].autoSync;
  }
  renderState(stored[STATE_KEY]);
  refreshStatus();

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'AUTO_STATUS_UPDATED' && msg.status) {
      renderStatus(msg.status);
    } else if (msg?.type === 'RECOVERY_PROGRESS' && msg.state) {
      renderState(msg.state);
    }
  });

  ['backendUrl', 'syncToken', 'autoSyncToggle'].forEach((id) => {
    $(id).addEventListener('change', () => {
      void saveConfig();
    });
  });

  $('authorizeBtn').addEventListener('click', () => {
    setMsg('Authorizing and detecting YouTube session…');
    chrome.runtime.sendMessage({ type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY', source: 'popup' }, () => {
      refreshStatus();
    });
  });

  $('pauseBtn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'TUBEPLUS_PAUSE_AUTO_RECOVERY' }, () => {
      refreshStatus();
    });
  });

  $('resumeBtn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'TUBEPLUS_RESUME_AUTO_RECOVERY' }, () => {
      refreshStatus();
    });
  });

  $('revokeBtn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'TUBEPLUS_REVOKE_AUTO_RECOVERY' }, () => {
      refreshStatus();
    });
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
    setMsg(`Exported ${currentState.entries.length} cached events.`);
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
      setMsg(`Copied ${currentState.entries.length} cached events.`);
    } catch {
      setMsg('Clipboard blocked — use Export JSON instead.', true);
    }
  });

  $('syncBtn').addEventListener('click', () => {
    void runManualBackendSync();
  });

  $('clearBtn').addEventListener('click', async () => {
    await chrome.storage.local.remove([STATE_KEY, SYNC_META_KEY]);
    renderState(null);
    setMsg('Cleared local extension preview cache.');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  void init();
});
