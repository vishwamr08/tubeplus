const STATE_KEY = 'tubeplus_yt_recovery_state_v1';
const CONFIG_KEY = 'tubeplus_yt_recovery_config_v1';
const BATCH_SIZE = 200;

const $ = (id) => document.getElementById(id);
let currentState = null;

function setMsg(text, isErr = false) {
  const el = $('msg');
  el.textContent = text || '';
  el.classList.toggle('err', Boolean(isErr));
}

function renderState(st) {
  currentState = st || null;
  const stats = st?.stats || { totalEvents: 0, uniqueVideos: 0, repeatedViews: 0, deleted: 0, privateCount: 0, unavailable: 0 };
  const isScanning = st?.status === 'scanning';
  $('statusVal').textContent = st?.status || 'Idle';
  $('eventsVal').textContent = String(stats.totalEvents || 0);
  $('uniqueVal').textContent = String(stats.uniqueVideos || 0);
  $('repeatedVal').textContent = String(stats.repeatedViews || 0);
  $('deletedVal').textContent = String(stats.deleted || 0);
  $('privateVal').textContent = String(stats.privateCount || 0);
  $('unavailVal').textContent = String(stats.unavailable || 0);
  $('scrollsVal').textContent = String(st?.scrollCount || 0);

  const authorized = $('authorizeCheck').checked;
  $('startBtn').disabled = !authorized || isScanning;
  $('pauseBtn').disabled = !isScanning;
  $('stopBtn').disabled = !isScanning;
  $('exportBtn').disabled = !(st?.entries?.length > 0);
  $('syncBtn').disabled = !(st?.entries?.length > 0);
}

async function getActiveYouTubeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !/https:\/\/(www|m)\.youtube\.com\//i.test(tab.url || '')) {
    throw new Error('Open https://www.youtube.com/feed/history in the active tab first.');
  }
  return tab;
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
}

async function sendTabMessage(type, payload = {}) {
  const tab = await getActiveYouTubeTab();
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

async function init() {
  const stored = await chrome.storage.local.get([STATE_KEY, CONFIG_KEY]);
  if (stored[CONFIG_KEY]) {
    if (stored[CONFIG_KEY].backendUrl) $('backendUrl').value = stored[CONFIG_KEY].backendUrl;
    if (stored[CONFIG_KEY].syncToken) $('syncToken').value = stored[CONFIG_KEY].syncToken;
  }
  renderState(stored[STATE_KEY]);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'RECOVERY_PROGRESS' && msg.state) {
      renderState(msg.state);
    }
  });

  $('authorizeCheck').addEventListener('change', () => renderState(currentState));

  $('startBtn').addEventListener('click', async () => {
    try {
      setMsg('Starting authorized scan...');
      const res = await sendTabMessage('RECOVERY_START', { opts: { maxIdleScrolls: 6, scrollDelayMs: 1600 } });
      if (!res?.ok) throw new Error(res?.error || 'Could not start recovery.');
      setMsg('Scanning visible YouTube watch history...');
    } catch (err) {
      setMsg(err.message, true);
    }
  });

  $('pauseBtn').addEventListener('click', async () => {
    try {
      await sendTabMessage('RECOVERY_PAUSE');
      setMsg('Paused. Click Start / Resume to continue from saved scroll position.');
    } catch (err) {
      setMsg(err.message, true);
    }
  });

  $('stopBtn').addEventListener('click', async () => {
    try {
      await sendTabMessage('RECOVERY_STOP');
      setMsg('Stopped.');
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

  $('syncBtn').addEventListener('click', async () => {
    const entries = currentState?.entries || [];
    if (!entries.length) return;
    const base = ($('backendUrl').value || '').trim().replace(/\/$/, '');
    const token = ($('syncToken').value || '').trim();
    if (!/^https?:\/\//i.test(base)) {
      setMsg('Enter a valid http(s) TubePlus backend URL.', true);
      return;
    }
    if (!token) {
      setMsg('Paste your TubePlus Sync Token (from History) first.', true);
      return;
    }
    await chrome.storage.local.set({ [CONFIG_KEY]: { backendUrl: base, syncToken: token } });

    const prog = $('syncProgress');
    const bar = $('syncBar');
    prog.classList.remove('hidden');
    bar.style.width = '5%';
    $('syncBtn').disabled = true;

    try {
      const startRep = await postWithRetry(`${base}/api/user/history/recovery/start`, token, {
        runId: currentState.runId,
        source: 'chrome_extension',
      });
      const runId = startRep.runId || currentState.runId;
      let latest = startRep;
      const totalBatches = Math.ceil(entries.length / BATCH_SIZE);

      for (let i = 0; i < totalBatches; i++) {
        const chunk = entries.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
        const isFinal = i === totalBatches - 1;
        latest = await postWithRetry(`${base}/api/user/history/recovery/batch`, token, {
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

      setMsg(`Done! ${latest.totalStoredEvents} events (${latest.uniqueVideos} unique, ${latest.repeatedViewsKept} repeated kept, ${latest.duplicatesSkipped} duplicate events skipped).`);
    } catch (err) {
      setMsg(`Sync failed: ${err.message}`, true);
    } finally {
      $('syncBtn').disabled = false;
    }
  });

  $('clearBtn').addEventListener('click', async () => {
    await chrome.storage.local.remove(STATE_KEY);
    renderState(null);
    setMsg('Cleared local extension cache.');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  void init();
});
