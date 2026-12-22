/* TubePlus Bridge Content Script (MV3 v2.1.0)
 *
 * Bridges the TubePlus web app (IndexedDB) and the MV3 background service worker:
 *  - Buffers incoming TUBEPLUS_BRIDGE_EVENTS until React emits TUBEPLUS_APP_READY.
 *  - Forwards runId, accountKey, coverageStatus, discoveredCount & real ACK metrics.
 *  - Relays one-time explicit authorization / pause / resume / revoke commands.
 *  - Zero cookies, zero passwords, zero token exposure, strictly origin-scoped.
 */
(() => {
  if (window.__tubeplusBridgeLoaded) return;
  window.__tubeplusBridgeLoaded = true;

  const BRIDGE_VERSION = '2.1.0';
  const BRIDGE_SOURCE = 'tubeplus-extension-bridge';
  const PAGE_SOURCE = 'tubeplus-web-app';
  const pendingAcks = new Map();
  let appReady = false;
  const bufferedBatches = [];

  function postToPage(type, payload = {}) {
    window.postMessage(
      {
        source: BRIDGE_SOURCE,
        type,
        version: BRIDGE_VERSION,
        ...payload,
      },
      window.location.origin,
    );
  }

  function deliverBatchToPage(item) {
    postToPage('SYNC_EVENTS', {
      syncId: item.syncId,
      sentAtMs: item.sentAtMs,
      runId: item.runId,
      accountKey: item.accountKey,
      coverageStatus: item.coverageStatus,
      discoveredCount: item.discoveredCount,
      entries: item.entries,
    });
  }

  function sendStatusReply(res) {
    if (chrome.runtime.lastError) return;
    if (res?.status) {
      postToPage('SYNC_STATUS', { status: res.status });
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin && event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== PAGE_SOURCE || !data.type) return;

    if (data.type === 'TUBEPLUS_EVENTS_ACK' && data.syncId) {
      const resolver = pendingAcks.get(data.syncId);
      if (resolver) {
        pendingAcks.delete(data.syncId);
        resolver(data);
      }
      return;
    }

    if (data.type === 'TUBEPLUS_APP_READY') {
      appReady = true;
      while (bufferedBatches.length > 0) {
        deliverBatchToPage(bufferedBatches.shift());
      }
      chrome.runtime.sendMessage({ type: 'TUBEPLUS_BRIDGE_READY' }, (res) => {
        if (chrome.runtime.lastError) return;
        postToPage('BRIDGE_CONNECTED', { status: res?.status || null });
      });
      return;
    }

    if (data.type === 'TUBEPLUS_REQUEST_SYNC') {
      chrome.runtime.sendMessage({ type: 'TUBEPLUS_TRIGGER_FLUSH' }).catch(() => {});
      return;
    }

    if (data.type === 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY') {
      chrome.runtime.sendMessage(
        { type: 'TUBEPLUS_AUTHORIZE_AUTO_RECOVERY', source: 'tubeplus_ui' },
        () => {
          chrome.runtime.sendMessage({ type: 'TUBEPLUS_GET_STATUS' }, sendStatusReply);
        },
      );
      return;
    }

    if (data.type === 'TUBEPLUS_PAUSE_AUTO_RECOVERY') {
      chrome.runtime.sendMessage({ type: 'TUBEPLUS_PAUSE_AUTO_RECOVERY' }, () => {
        chrome.runtime.sendMessage({ type: 'TUBEPLUS_GET_STATUS' }, sendStatusReply);
      });
      return;
    }

    if (data.type === 'TUBEPLUS_RESUME_AUTO_RECOVERY') {
      chrome.runtime.sendMessage(
        { type: 'TUBEPLUS_RESUME_AUTO_RECOVERY', forceFull: Boolean(data.forceFull) },
        () => {
          chrome.runtime.sendMessage({ type: 'TUBEPLUS_GET_STATUS' }, sendStatusReply);
        },
      );
      return;
    }

    if (data.type === 'TUBEPLUS_REVOKE_AUTO_RECOVERY') {
      chrome.runtime.sendMessage({ type: 'TUBEPLUS_REVOKE_AUTO_RECOVERY' }, () => {
        chrome.runtime.sendMessage({ type: 'TUBEPLUS_GET_STATUS' }, sendStatusReply);
      });
      return;
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'TUBEPLUS_BRIDGE_EVENTS') {
      const syncId = msg.syncId || `ack_${Date.now()}`;
      const timer = setTimeout(() => {
        if (pendingAcks.has(syncId)) {
          pendingAcks.delete(syncId);
          sendResponse({ ok: false, error: 'Page ack timeout' });
        }
      }, 15000);

      pendingAcks.set(syncId, (ack) => {
        clearTimeout(timer);
        sendResponse({
          ok: true,
          added: Number(ack.added || 0),
          duplicatesSkipped: Number(ack.duplicatesSkipped || 0),
          failed: Number(ack.failed || 0),
          latencyMs: ack.latencyMs,
        });
      });

      const batchItem = {
        syncId,
        sentAtMs: msg.sentAtMs || Date.now(),
        runId: msg.runId,
        accountKey: msg.accountKey,
        coverageStatus: msg.coverageStatus,
        discoveredCount: msg.discoveredCount,
        entries: msg.entries || [],
      };
      if (appReady) {
        deliverBatchToPage(batchItem);
      } else {
        bufferedBatches.push(batchItem);
      }
      return true;
    }

    if (msg.type === 'TUBEPLUS_BRIDGE_STATUS') {
      if (appReady) {
        postToPage('SYNC_STATUS', { status: msg.status || null });
      }
      sendResponse({ ok: true });
    }
  });

  // Notify service worker bridge exists (React triggers flush again once TUBEPLUS_APP_READY fires)
  chrome.runtime.sendMessage({ type: 'TUBEPLUS_BRIDGE_READY' }, (res) => {
    if (chrome.runtime.lastError) return;
    if (appReady) {
      postToPage('BRIDGE_CONNECTED', { status: res?.status || null });
    }
  });
})();
